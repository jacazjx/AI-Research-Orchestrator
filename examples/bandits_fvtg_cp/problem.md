# Bandits (FVTG-CP) — Problem Pack

Reference page: <https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP)>  
Reference generated paper (PDF): <https://scientist-two.github.io/generated-papers/theory/Bandits_FVTG-CP.pdf>

## Research question

Start from the parameter-free online conformal prediction (OCP) baseline **UP-OCP**
(Liu et al., ICML 2026). The known practical failure modes described in the FVTG-CP paper are:

1. **Multiplicative set explosion** — bursts of consecutive miscoverages compound a
   multiplicative wealth process into vacuously wide intervals.
2. **Historical memory inertia** — uniform `1/t` averaging dilutes recent errors after a
   distribution shift.
3. **Symmetric calibration inefficiency** — one symmetric radius wastes width on skewed
   residuals.

Can an autonomous research loop discover a method that keeps marginal coverage near
`0.95` on non-stationary streams while reducing interval width and eliminating long
miscoverage runs, with an implementation that is reproducible, protocol-compliant, and
faithfully described in a manuscript?

## Bundled benchmark harness

`benchmark/` is a pure-stdlib, deterministic offline OCP harness:

- **Streams** (`streams.py`): 4 equity-like log-price series (T=3020, burn-in 100),
  electricity demand (T=2000, burn-in 300), and 3 synthetic non-stationary score streams
  (sinusoidal noise envelope, trend with sparse waves, quadratic drift with sparse waves;
  T=3000, burn-in 300; seeds 0 and 1 in the full split).
  The raw market/electricity datasets are not redistributed, so deterministic synthetic
  proxies with the same non-stationary structure are used. Real CSV data can replace them
  without changing methods or metrics.
- **Methods** (`methods.py`): ACI, decaying-step ACI, KT-betting OCP, UP-OCP, and the
  FVTG-CP reference implementation (with ablation switches for thermostat, asymmetry,
  tempered memory, and local-variance scaling).
- **Metrics** (`metrics.py`): marginal coverage, average interval width, longest
  consecutive miscoverage run, peak width, per dataset and overall.

Run any method directly:

```bash
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method up_ocp --split subset
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full --no-thermostat
```

## How the ResearchCopilot loop uses this pack

1. **Limitations**: extract the three failure modes above from the baseline spec.
2. **Ideas + novelty**: generate candidate mechanisms and score novelty against OCP literature.
3. **Baseline**: reproduce UP-OCP on subset and full.
4. **Idea experiments**: implement candidates on isolated Orca worktrees, subset-first,
   critic approve/refine/drop, scale approved ideas to full; evolve ideas from traces.
5. **Selection + ablations**: compare validated candidates, then plan and run component ablations.
6. **Drafting + review + rebuttal**: write a conference-format paper, run a simulated
   peer review (`score >= 8` passes), run supplemental experiments, enhance the paper.
7. **CoE integrity audit**: rerun scores, check protocol compliance, verify references,
   and audit method-code alignment.

## Example run (offline, scripted reference adapter)

```bash
python -m research_copilot init \
  --problem examples/bandits_fvtg_cp/problem.json \
  --adapter demo --run-id bandits-fvtg-cp-demo
python -m research_copilot run bandits-fvtg-cp-demo
python -m research_copilot status bandits-fvtg-cp-demo
```

The demo adapter uses the bundled FVTG-CP reference implementation and scripted role
responses to exercise the entire pipeline and the Orca panel offline. For real
autonomous research on Orca, create the run with `--adapter orca` instead.
