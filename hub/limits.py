"""Usage limits for the public hub, kept in memory (they reset on restart)."""

import time
from collections import deque

DAY = 86400


class LimitReached(Exception):
    pass


class Limits:
    def __init__(self, per_minute: int = 4, per_day: int = 20, everyone_per_day: int = 300, running: int = 4):
        self.per_minute, self.per_day = per_minute, per_day
        self.everyone_per_day, self.max_running = everyone_per_day, running
        self.running = 0
        self._visitors: dict[str, deque[float]] = {}
        self._everyone: deque[float] = deque()

    def start(self, visitor: str) -> int:
        """Count one question. Returns how many the visitor has left today. Call finish() after."""
        now = time.monotonic()
        for key in [k for k, v in self._visitors.items() if now - v[-1] > DAY]:
            del self._visitors[key]
        while self._everyone and now - self._everyone[0] > DAY:
            self._everyone.popleft()
        mine = self._visitors.get(visitor, deque())
        while mine and now - mine[0] > DAY:
            mine.popleft()
        if len(mine) >= self.per_day:
            raise LimitReached(f"That's all {self.per_day} of your questions for today. Come back tomorrow!")
        if sum(now - t < 60 for t in mine) >= self.per_minute:
            raise LimitReached("That was quick! Try again in a minute.")
        if len(self._everyone) >= self.everyone_per_day:
            raise LimitReached("The town is closed for today: everyone's free questions are used up. Back tomorrow!")
        if self.running >= self.max_running:
            raise LimitReached("The hub is busy with other visitors. Try again in a few seconds.")
        mine.append(now)
        self._visitors[visitor] = mine
        self._everyone.append(now)
        self.running += 1
        return self.per_day - len(mine)

    def finish(self) -> None:
        self.running -= 1
