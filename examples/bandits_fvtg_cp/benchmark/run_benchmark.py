#!/usr/bin/env python3
"""Run the Bandits (FVTG-CP) online conformal prediction benchmark.

Examples:
    python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method up_ocp --split subset
    python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full --output out.json
    python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full --no-thermostat
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

from .methods import make_method
from .metrics import aggregate, evaluate_stream
from .streams import get_streams, stream_protocol


def protocol_hash() -> str:
    here = Path(__file__).resolve().parent
    h = hashlib.sha256()
    for name in ("streams.py", "metrics.py"):
        h.update((here / name).read_bytes())
    payload = json.dumps(stream_protocol(), sort_keys=True).encode("utf-8")
    h.update(payload)
    return h.hexdigest()[:16]


def run(method_name: str, split: str, options: dict | None = None) -> dict:
    method = make_method(method_name, options)
    per_dataset = {}
    for stream in get_streams(split):
        covered: list[bool] = []
        widths: list[float] = []
        for x, yhat, y in zip(stream.x, stream.yhat, stream.y):
            lower, upper = method.interval(x, yhat)
            widths.append(max(0.0, upper - lower))
            covered.append(bool(lower <= y <= upper))
            method.update(x, y, yhat, lower, upper)
        per_dataset[stream.name] = evaluate_stream(covered, widths, stream.burnin)
    metrics = aggregate(per_dataset)
    return {
        "method": method_name,
        "split": split,
        "options": options or {},
        "protocol_hash": protocol_hash(),
        "protocol": stream_protocol(),
        "metrics": metrics,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Online conformal prediction benchmark")
    parser.add_argument("--method", default="fvtg_cp", choices=["aci", "baseline", "decaying_aci", "kt", "up_ocp", "fvtg_cp"])
    parser.add_argument("--split", default="subset", choices=["subset", "full"])
    parser.add_argument("--output", default=None)
    parser.add_argument("--alpha", type=float, default=0.05)
    # Ablation switches for FVTG-CP.
    parser.add_argument("--no-thermostat", action="store_true")
    parser.add_argument("--symmetric", action="store_true")
    parser.add_argument("--uniform-memory", action="store_true")
    parser.add_argument("--global-scale", action="store_true")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)
    options: dict = {"alpha": args.alpha}
    if args.method == "fvtg_cp":
        options.update(
            {
                "use_thermostat": not args.no_thermostat,
                "asymmetric": not args.symmetric,
                "tempered_memory": not args.uniform_memory,
                "local_variance": not args.global_scale,
            }
        )
    result = run(args.method, args.split, options)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).write_text(text + "\n", encoding="utf-8")
    if not args.quiet:
        overall = result["metrics"]["overall"]
        print(
            f"{args.method} ({args.split}): coverage={overall['coverage']:.4f} "
            f"avg_width={overall['avg_width']:.4f} longest_error_run={overall['longest_error_run']} "
            f"protocol={result['protocol_hash']}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
