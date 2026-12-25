"""Finnox's asynchronous file-analysis HTTP contract."""

from dataclasses import dataclass
from pathlib import Path
import re
from typing import Any

import httpx

from app.config import Settings

REQUEST_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,199}")
TASK_STATES = {"queued", "processing", "completed", "failed", "not_executed"}


@dataclass
class FinnoxError(Exception):
    message: str
    status_code: int = 502
    retry_after: str | None = None
    uncertain: bool = False


class FinnoxClient:
    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None) -> None:
        self.settings = settings
        self.transport = transport

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        if not self.settings.api_token:
            raise FinnoxError("请在服务端 .env 中配置 FINNOX_API_TOKEN 后重启。", 503)
        try:
            with httpx.Client(
                base_url=self.settings.api_base,
                headers={"Authorization": f"Bearer {self.settings.api_token}"},
                timeout=httpx.Timeout(300 if method == "POST" else 45, connect=10),
                transport=self.transport,
            ) as client:
                response = client.request(method, path, **kwargs)
        except httpx.RequestError as exc:
            raise FinnoxError("暂时无法连接 Finnox，请稍后重试。", 503, uncertain=True) from exc
        try:
            body = response.json()
        except ValueError as exc:
            raise FinnoxError("Finnox 返回了无效响应，请稍后重试。", uncertain=True) from exc
        if not response.is_success:
            detail = body.get("detail", {}) if isinstance(body, dict) else {}
            message = detail.get("message") if isinstance(detail, dict) else detail
            message = str(message or f"Finnox 请求失败（HTTP {response.status_code}）")
            message = message.replace(self.settings.api_token, "[已隐藏]")
            raise FinnoxError(message[:500], response.status_code, response.headers.get("Retry-After"), response.status_code >= 500)
        if not isinstance(body, dict):
            raise FinnoxError("Finnox 响应结构无效。", uncertain=True)
        if method == "POST":
            if response.status_code != 202 or not REQUEST_ID.fullmatch(str(body.get("request_id", ""))):
                raise FinnoxError("暂未获取到分析结果，请点击“重新分析”重试。", uncertain=True)
        elif body.get("status") not in TASK_STATES:
            raise FinnoxError("Finnox 返回了未知任务状态，请稍后重新查询。")
        return body

    def submit(self, media: Path, filename: str, content_type: str, options: dict[str, Any], key: str) -> dict[str, Any]:
        with media.open("rb") as file:
            return self._request(
                "POST", "/v1/analyses",
                files={"file": (filename, file, content_type)},
                data={name: str(value) for name, value in options.items() if value not in (None, "")},
                headers={"Idempotency-Key": key},
            )

    def query(self, request_id: str) -> dict[str, Any]:
        if not REQUEST_ID.fullmatch(request_id):
            raise FinnoxError("任务编号无效。", 422)
        body = self._request("GET", f"/v1/analyses/{request_id}")
        if body.get("request_id") != request_id:
            raise FinnoxError("Finnox 返回的任务编号不匹配。")
        if body["status"] == "completed" and not isinstance(body.get("result"), dict):
            raise FinnoxError("Finnox 已完成任务，但未返回可用结果。")
        return body
