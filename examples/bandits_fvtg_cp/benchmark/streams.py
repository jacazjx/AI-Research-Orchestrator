"""Deterministic streaming forecast benchmarks for the online conformal prediction demo.

The reference paper evaluates on 8 streams: four US equity log-price series,
New South Wales electricity demand, and three synthetic non-stationary score
streams.  Raw third-party market/electricity data is not redistributed here, so
this offline harness provides deterministic synthetic proxies with the same
shape, non-stationarity, and regime-shift characteristics.  Real CSV data can be
plugged in via ``Stream`` objects without changing the method code or protocol
metrics.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Any


@dataclass
class Stream:
    name: str
    group: str
    burnin: int
    y: list[float]
    yhat: list[float]
    x: list[list[float]] = field(default_factory=list)

    def __len__(self) -> int:
        return len(self.y)


def _equity(name: str, seed: int, n: int = 3020) -> Stream:
    """Synthetic equity-like log-price series with volatility clustering."""
    rng = random.Random(seed)
    price = 100.0
    y: list[float] = []
    yhat: list[float] = []
    x: list[list[float]] = []
    prev = price
    vol = 0.012
    for t in range(n):
        # GARCH-like volatility clustering plus occasional regime shocks.
        prev_vol = vol
        shock = rng.gauss(0.0, vol)
        if t % 420 in (0, 1, 2):
            shock *= 4.0
        vol = max(0.004, min(0.08, 0.94 * vol + 0.06 * abs(shock)))
        drift = 0.00025 * math.sin(t / 90.0)
        price = max(1.0, price * math.exp(drift + shock))
        y.append(math.log(price))
        yhat.append(math.log(prev))
        x.append([prev_vol])
        prev = price
    return Stream(name=name, group="equities", burnin=100, y=y, yhat=yhat, x=x)


def _electricity(seed: int, n: int = 2000) -> Stream:
    """Synthetic NSW demand-like series with AR(3) point forecasts."""
    rng = random.Random(seed)
    series: list[float] = []
    for t in range(n):
        trend = 0.0025 * t
        season = 0.9 * math.sin(2 * math.pi * t / 48.0) + 0.35 * math.sin(2 * math.pi * t / 7.0)
        ar = 0.0
        if len(series) >= 3:
            ar = 0.55 * series[-1] - 0.25 * series[-2] + 0.12 * series[-3]
        noise = rng.gauss(0.0, 0.22)
        series.append(trend + season + ar + noise)
    y = series[:]
    yhat: list[float] = []
    for t in range(n):
        if t < 3:
            yhat.append(series[0])
        else:
            yhat.append(series[t - 1] * 0.55 - series[t - 2] * 0.25 + series[t - 3] * 0.12)
    x = [[0.0] for _ in y]
    return Stream(name="elec2", group="electricity", burnin=300, y=y, yhat=yhat, x=x)


def _synthetic_scores(kind: str, seed: int, n: int = 3000, burnin: int = 300) -> Stream:
    """Directly simulated non-stationary score streams (point forecast 0)."""
    rng = random.Random(seed + {"sin": 101, "trend": 202, "quad": 303}[kind])
    scores: list[float] = []
    feats: list[list[float]] = []
    for t in range(n):
        phase = 2 * math.pi * t / 600.0
        if kind == "sin":
            envelope = 0.4 + 1.6 * (0.5 + 0.5 * math.sin(phase))
            shock = 1.0 if (t % 700) in range(0, 40) else 0.0
            score = (rng.gauss(0.0, envelope) + shock * 1.5 * math.sin(t / 13.0))
            scale_cov = envelope
        elif kind == "trend":
            base = 0.35 * math.sin(phase)
            wave = 0.0
            if (t % 900) < 80:
                wave = 1.2 * math.exp(-((t % 900) / 25.0)) * math.sin(t / 7.0)
            score = base + wave + rng.gauss(0.0, 0.25)
            scale_cov = 0.25 + abs(wave) * 0.5
        else:
            base = 1.5 * ((t - n / 2) / n) ** 2 - 0.3
            wave = 0.0
            if (t % 1100) < 70:
                wave = -1.4 * math.exp(-((t % 1100) / 22.0)) * math.cos(t / 9.0)
            score = base + wave + rng.gauss(0.0, 0.35)
            scale_cov = 0.35 + abs(wave) * 0.5
        # Skewed tail so asymmetric calibration matters.
        if score > 0:
            score *= 1.35
        scores.append(score)
        feats.append([scale_cov])
    name = {"sin": "synth_sin_envelope", "trend": "synth_trend_waves", "quad": "synth_quad_drift"}[kind]
    if seed:
        name = f"{name}_s{seed}"
    return Stream(name=name, group="synthetic", burnin=burnin, y=scores, yhat=[0.0] * n, x=feats)


def get_streams(split: str = "full") -> list[Stream]:
    """Return the benchmark streams for ``subset`` or ``full`` split."""
    if split not in {"subset", "full"}:
        raise ValueError(f"unknown split: {split}")
    equities = [
        _equity("equity_AXP", 11),
        _equity("equity_AAPL", 12),
        _equity("equity_AMZN", 13),
        _equity("equity_GOOGL", 14),
    ]
    elec = _electricity(21)
    if split == "subset":
        return [equities[0], elec, _synthetic_scores("sin", 0)]
    synth = []
    for seed in (0, 1):
        synth.append(_synthetic_scores("sin", seed))
        synth.append(_synthetic_scores("trend", seed))
        synth.append(_synthetic_scores("quad", seed))
    return equities + [elec] + synth


def stream_protocol() -> dict[str, Any]:
    """Protocol description used for hashing/immutability checks."""
    return {
        "protocol_version": "fvtg-cp-offline-v1",
        "split": {"subset": ["equity_AXP", "elec2", "synth_sin_envelope"], "full": "4 equities + elec2 + 3 synthetic x 2 seeds"},
        "burnin": {"equities": 100, "electricity": 300, "synthetic": 300},
        "lengths": {"equities": 3020, "electricity": 2000, "synthetic": 3000},
        "target_coverage": 0.95,
    }
