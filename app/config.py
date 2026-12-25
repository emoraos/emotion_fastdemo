"""Server configuration; credentials never enter browser responses."""

from dataclasses import dataclass
import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MAX_VIDEO_BYTES = 100_000_000


@dataclass(frozen=True)
class Settings:
    storage_dir: Path
    api_base: str
    api_token: str

    @classmethod
    def from_env(cls) -> "Settings":
        load_dotenv(PROJECT_ROOT / ".env", override=False)
        directory = Path(os.getenv("LOCAL_STORAGE_DIR") or "storage").expanduser()
        if not directory.is_absolute():
            directory = PROJECT_ROOT / directory
        return cls(
            storage_dir=directory.resolve(),
            api_base=(os.getenv("FINNOX_API_BASE") or "https://api-t.emoraos.com:4443").rstrip("/"),
            api_token=os.getenv("FINNOX_API_TOKEN", "").strip(),
        )
