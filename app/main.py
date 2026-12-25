"""A standalone local video library backed by Finnox file analysis."""

import json
import math
from pathlib import Path
import shutil
import subprocess
from threading import Lock
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.config import MAX_VIDEO_BYTES, Settings
from app.finnox import FinnoxClient, FinnoxError
from app.repository import Repository

STATIC = Path(__file__).parent / "static"


class AnalysisOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    language: Literal["zh", "en"] = "zh"
    video_fps: Literal["default", "high"] = "default"
    segment_step_seconds: int = Field(default=3, ge=1, le=60)


def safe_filename(value: str) -> str:
    name = Path(value.replace("\\", "/")).name.strip()
    name = "".join(character for character in name if ord(character) >= 32)
    if not name or name in {".", ".."}:
        raise HTTPException(422, "请输入有效文件名。")
    return name[:200]


def probe_video(path: Path) -> float:
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", str(path)],
            capture_output=True, text=True, check=True, timeout=30,
        )
        metadata = json.loads(result.stdout)
        duration = float(metadata.get("format", {}).get("duration", 0))
        if not any(stream.get("codec_type") == "video" for stream in metadata.get("streams", [])):
            raise ValueError("No video stream")
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("Invalid duration")
        return duration
    except FileNotFoundError as exc:
        raise HTTPException(503, "未找到 ffprobe，请先安装 FFmpeg。") from exc
    except (ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, "无法读取视频，请使用有效的 MP4 或 WebM 文件。") from exc


def create_app(settings: Settings | None = None, transport: httpx.BaseTransport | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    repository = Repository(settings.storage_dir)
    finnox = FinnoxClient(settings, transport)
    app = FastAPI(title="Finnox Video Emotion Demo")
    app.mount("/assets", StaticFiles(directory=STATIC), name="assets")
    task_locks: dict[str, Lock] = {}

    def video_or_404(video_id: UUID | str) -> dict[str, Any]:
        video = repository.get_video(str(video_id))
        if not video:
            raise HTTPException(404, "视频不存在。")
        return video

    def analysis_or_404(analysis_id: UUID | str) -> dict[str, Any]:
        analysis = repository.get_analysis(str(analysis_id))
        if not analysis:
            raise HTTPException(404, "分析记录不存在。")
        return analysis

    def media_path(video_id: str) -> Path:
        path = repository.videos_dir / str(UUID(video_id)) / "original"
        if not path.is_file():
            raise HTTPException(404, "本地视频文件已不存在。")
        return path

    def send_submission(analysis: dict[str, Any]) -> dict[str, Any]:
        video = video_or_404(analysis["video_id"])
        try:
            task = finnox.submit(media_path(video["id"]), video["filename"], video["content_type"], analysis["options"], analysis["id"])
        except FinnoxError as exc:
            return repository.update_analysis(
                analysis["id"], status="submission_unknown" if exc.uncertain else "failed", error=exc.message,
            )
        return repository.update_analysis(analysis["id"], status="queued", request_id=task["request_id"], response=task)

    @app.exception_handler(FinnoxError)
    async def upstream_error(request: Any, error: FinnoxError) -> JSONResponse:
        headers = {"Retry-After": error.retry_after} if error.retry_after else {}
        return JSONResponse(status_code=error.status_code, content={"detail": error.message}, headers=headers)

    @app.get("/", include_in_schema=False)
    def home() -> FileResponse:
        return FileResponse(STATIC / "index.html")

    @app.get("/healthz", include_in_schema=False)
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/config")
    def configuration() -> dict[str, Any]:
        return {"configured": bool(settings.api_token), "max_video_bytes": MAX_VIDEO_BYTES}

    @app.get("/api/videos")
    def list_videos() -> list[dict[str, Any]]:
        return repository.list_videos()

    @app.post("/api/videos", status_code=201)
    def upload_video(file: UploadFile = File(...)) -> dict[str, Any]:
        content_type = (file.content_type or "").partition(";")[0].lower()
        if content_type not in {"video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/x-msvideo"}:
            raise HTTPException(415, "仅支持上传视频文件。")
        filename = safe_filename(file.filename or "video.mp4")
        if file.size is not None and file.size > MAX_VIDEO_BYTES:
            raise HTTPException(413, "视频不能超过 100 MB。")
        video_id = str(uuid4())
        directory = repository.videos_dir / video_id
        directory.mkdir()
        try:
            size = 0
            with (directory / "original").open("wb") as output:
                while chunk := file.file.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_VIDEO_BYTES:
                        raise HTTPException(413, "视频不能超过 100 MB。")
                    output.write(chunk)
            if not size:
                raise HTTPException(422, "视频文件为空。")
            duration = probe_video(directory / "original")
            repository.add_video(video_id, filename, content_type, size, duration)
        except Exception:
            shutil.rmtree(directory)
            raise
        finally:
            file.file.close()
        return video_or_404(video_id)

    @app.get("/api/videos/{video_id}")
    def get_video(video_id: UUID) -> dict[str, Any]:
        return {**video_or_404(video_id), "analyses": repository.list_analyses(str(video_id))}

    @app.get("/api/videos/{video_id}/stream")
    def stream_video(video_id: UUID) -> FileResponse:
        video = video_or_404(video_id)
        return FileResponse(media_path(video["id"]), media_type=video["content_type"])

    @app.get("/api/videos/{video_id}/download")
    def download_video(video_id: UUID) -> FileResponse:
        video = video_or_404(video_id)
        return FileResponse(media_path(video["id"]), media_type=video["content_type"], filename=video["filename"])

    @app.post("/api/videos/{video_id}/analyses", status_code=202)
    def start_analysis(video_id: UUID, options: AnalysisOptions) -> dict[str, Any]:
        video = video_or_404(video_id)
        media_path(video["id"])
        if not settings.api_token:
            raise HTTPException(503, "请在服务端 .env 中配置 FINNOX_API_TOKEN 后重启。")
        analysis, created = repository.reserve_analysis(video["id"], options.model_dump())
        if not created:
            return analysis
        with task_locks.setdefault(analysis["id"], Lock()):
            return send_submission(analysis)

    @app.post("/api/analyses/{analysis_id}/retry", status_code=202)
    def retry_submission(analysis_id: UUID) -> dict[str, Any]:
        if not settings.api_token:
            raise HTTPException(503, "请在服务端 .env 中配置 FINNOX_API_TOKEN 后重启。")
        with task_locks.setdefault(str(analysis_id), Lock()):
            analysis = analysis_or_404(analysis_id)
            if analysis["status"] != "submission_unknown":
                raise HTTPException(409, "仅分析状态未确认的任务可以重试分析。")
            return send_submission(analysis)

    @app.get("/api/analyses/{analysis_id}")
    def get_analysis(analysis_id: UUID) -> dict[str, Any]:
        with task_locks.setdefault(str(analysis_id), Lock()):
            analysis = analysis_or_404(analysis_id)
            if analysis["status"] not in {"queued", "processing"}:
                return analysis
            try:
                response = finnox.query(analysis["request_id"])
            except FinnoxError as exc:
                if exc.status_code in {404, 410}:
                    return repository.update_analysis(str(analysis_id), status="failed", error="Finnox 任务已过期或不存在，可重新分析。")
                raise
            status = "failed" if response["status"] == "not_executed" else response["status"]
            error = response.get("error") if status == "failed" else None
            if response["status"] == "not_executed" and not error:
                error = "任务未执行，可重新分析。"
            if error:
                error = json.dumps(error, ensure_ascii=False) if isinstance(error, dict) else str(error)
                error = error.replace(settings.api_token, "[已隐藏]")[:500]
            return repository.update_analysis(str(analysis_id), status=status, response=response, error=error)

    @app.get("/api/analyses/{analysis_id}/result")
    def download_result(analysis_id: UUID) -> JSONResponse:
        analysis = analysis_or_404(analysis_id)
        if analysis["status"] != "completed":
            raise HTTPException(409, "分析完成后才能下载结果。")
        return JSONResponse(analysis["response"], headers={"Content-Disposition": f'attachment; filename="finnox-{analysis_id}.json"'})

    return app


app = create_app()
