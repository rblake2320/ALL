"""The sculpted skull as a function of direction (sources/head.json, written by prep_sculpt.py).

The head stays a star-shaped surface around one centre, so everything that is laid on it - mouth, brows, eyelids,
stitches, hair, glasses - keeps projecting onto exactly the skin that is drawn. Sampling is a uniform cubic B-spline
over the direction grid: smooth to the second derivative, so normals taken from it never show the grid.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / 'sources' / 'head.json'


def _weights(t: float) -> tuple[float, float, float, float]:
    t2, t3 = t * t, t * t * t
    return ((1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6)


class HeadMap:
    def __init__(self, path: Path = SOURCE):
        js = json.loads(Path(path).read_text(encoding='utf-8'))
        self.na, self.ne = js['azimuths'], js['elevations']
        self.radius_rows = [[v / 1e4 for v in row] for row in js['radiusMm10']]
        self.tone_rows = [[v / 100 for v in row] for row in js['tonePercent']]
        if len(self.radius_rows) != self.ne or any(len(r) != self.na for r in self.radius_rows + self.tone_rows):
            raise ValueError(f'{Path(path).name}: grid size does not match its header')

    def _sample(self, rows: list[list[float]], az: float, el: float) -> float:
        x = (az + math.pi) / (2 * math.pi) * self.na
        y = (el + math.pi / 2) / math.pi * (self.ne - 1)
        i, j = math.floor(x), math.floor(y)
        wx, wy = _weights(x - i), _weights(y - j)
        out = 0.0
        for b in range(4):
            r, turn = j + b - 1, 0
            if r < 0:                       # past a pole: the same meridian continues on the far side
                r, turn = -r, self.na // 2
            elif r >= self.ne:
                r, turn = 2 * (self.ne - 1) - r, self.na // 2
            row = rows[r]
            out += wy[b] * sum(wx[a] * row[(i + a - 1 + turn) % self.na] for a in range(4))
        return out

    def radius(self, az: float, el: float) -> float:
        return self._sample(self.radius_rows, az, el)

    def tone(self, az: float, el: float) -> float:
        """Painted light and dark, a grey multiplier of the skin colour."""
        return self._sample(self.tone_rows, az, el)
