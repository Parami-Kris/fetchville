"""Visitors' uploaded files. Kept in memory only, and forgotten after an idle hour."""

import secrets
import time

from mcp_servers.data.dataset import Dataset

IDLE_SECONDS = 3600
MAX_FILES = 20  # about 8 MB each at worst; free hosts give 512 MB in all


class Uploads:
    def __init__(self):
        self._files: dict[str, tuple[float, Dataset]] = {}

    def add(self, data: Dataset) -> str:
        self._forget_old()
        while len(self._files) >= MAX_FILES:
            self.remove(min(self._files, key=lambda k: self._files[k][0]))
        key = secrets.token_urlsafe(24)  # the only way to reach the file
        self._files[key] = (time.monotonic(), data)
        return key

    def get(self, key: str) -> Dataset | None:
        self._forget_old()
        if key not in self._files:
            return None
        data = self._files[key][1]
        self._files[key] = (time.monotonic(), data)
        return data

    def remove(self, key: str) -> None:
        self._files.pop(key, None)  # freed once any running query lets go of it

    def _forget_old(self) -> None:
        now = time.monotonic()
        for key in [k for k, (used, _) in self._files.items() if now - used > IDLE_SECONDS]:
            self.remove(key)
