"""Online conformal prediction methods used by the Bandits (FVTG-CP) example.

Baselines: ACI, decaying-step ACI, KT-betting OCP, UP-OCP (universal portfolio
over step sizes).  The simplified baselines use a shared causal residual-scale
EWMA so their width updates are scale-free like the parameter-free methods in
the literature, keeping comparisons fair across streams of different scale.

Reference candidate: FVTG-CP (thermostatic dual-channel controller with tempered
memory and local-variance scale), implemented from the reference paper with
switches for component ablations.
"""

from __future__ import annotations

import math
from typing import Any


def _softplus(x: float) -> float:
    if x > 30.0:
        return x
    if x < -30.0:
        return math.exp(x)
    return math.log1p(math.exp(x))


def _softplus_inv(y: float) -> float:
    if y <= 0:
        return -30.0
    if y > 1e3:
        return y
    return math.log(math.expm1(y))


class BaseOCPMethod:
    name = "base"

    def interval(self, x: list[float], yhat: float) -> tuple[float, float]:
        raise NotImplementedError

    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        raise NotImplementedError


class ScaledOCPMethod(BaseOCPMethod):
    """Shared causal EWMA scale wrapper for the multiplicative baselines."""

    ema_beta = 0.02

    def __init__(self, alpha: float = 0.05, init_factor: float = 1.0):
        self.alpha = alpha
        self.factor = init_factor
        self.s_ema: float | None = None

    def _scale(self) -> float:
        return self.s_ema if self.s_ema is not None else 0.5

    def interval(self, x: list[float], yhat: float) -> tuple[float, float]:
        r = max(0.0, self.factor * self._scale())
        return yhat - r, yhat + r

    def _update_scale(self, y: float, yhat: float) -> None:
        residual = max(abs(y - yhat), 1e-4)
        if self.s_ema is None:
            self.s_ema = residual
        else:
            self.s_ema = (1.0 - self.ema_beta) * self.s_ema + self.ema_beta * residual

    def _miscoverage(self, y: float, lower: float, upper: float) -> float:
        return 1.0 if (y < lower or y > upper) else 0.0

    def _clamp_factor(self, factor: float) -> float:
        return max(1e-3, min(1e4, factor))


class ACI(ScaledOCPMethod):
    """Adaptive Conformal Inference (Gibbs & Candes, 2021)."""

    name = "aci"

    def __init__(self, alpha: float = 0.05, eta: float = 0.05, init_factor: float = 1.0):
        super().__init__(alpha=alpha, init_factor=init_factor)
        self.eta = eta

    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        mis = self._miscoverage(y, lower, upper)
        self.factor = self._clamp_factor(self.factor * math.exp(self.eta * (mis - self.alpha)))
        self._update_scale(y, yhat)


class DecayingACI(ScaledOCPMethod):
    """ACI with decaying step size (a standard stabilization variant)."""

    name = "decaying_aci"

    def __init__(self, alpha: float = 0.05, eta: float = 0.05, init_factor: float = 1.0):
        super().__init__(alpha=alpha, init_factor=init_factor)
        self.eta = eta
        self.t = 0

    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        self.t += 1
        mis = self._miscoverage(y, lower, upper)
        eta_t = self.eta / math.sqrt(self.t)
        self.factor = self._clamp_factor(self.factor * math.exp(eta_t * (mis - self.alpha)))
        self._update_scale(y, yhat)


class KTOCP(ScaledOCPMethod):
    """Symmetric normalized-subgradient betting-style OCP baseline (KT-like)."""

    name = "kt"

    def __init__(self, alpha: float = 0.05, eta: float = 0.02, init_factor: float = 1.0):
        super().__init__(alpha=alpha, init_factor=init_factor)
        self.eta = eta
        self.scale = math.sqrt(alpha * (1.0 - alpha))

    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        mis = self._miscoverage(y, lower, upper)
        g = (mis - self.alpha) / self.scale
        self.factor = self._clamp_factor(self.factor * math.exp(self.eta * g))
        self._update_scale(y, yhat)


class UPOCP(ScaledOCPMethod):
    """Universal-portfolio OCP baseline: Hedge over subgradient step sizes."""

    name = "up_ocp"

    def __init__(self, alpha: float = 0.05, init_factor: float = 1.0):
        super().__init__(alpha=alpha, init_factor=init_factor)
        self.scale = math.sqrt(alpha * (1.0 - alpha))
        self.etas = [0.004, 0.008, 0.016, 0.032, 0.064]
        self.factors = [init_factor] * len(self.etas)
        self.log_weights = [0.0] * len(self.etas)
        self.weights = [1.0 / len(self.etas)] * len(self.etas)

    def interval(self, x: list[float], yhat: float) -> tuple[float, float]:
        factor = sum(w * f for w, f in zip(self.weights, self.factors))
        r = max(0.0, factor * self._scale())
        return yhat - r, yhat + r

    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        abs_err = abs(y - yhat)
        scale = self._scale()
        mis = self._miscoverage(y, lower, upper)
        g = (mis - self.alpha) / self.scale
        for i, eta in enumerate(self.etas):
            r = max(1e-9, self.factors[i] * scale)
            # Pinball loss for the (1-alpha)-quantile of |residual|.
            if abs_err > r:
                loss = (1.0 - self.alpha) * (abs_err - r) / max(scale, 1e-6)
            else:
                loss = self.alpha * (r - abs_err) / max(scale, 1e-6)
            self.log_weights[i] -= eta * loss
            self.factors[i] = self._clamp_factor(self.factors[i] * math.exp(eta * g))
        m = max(self.log_weights)
        weights = [math.exp(lw - m) for lw in self.log_weights]
        s = sum(weights) or 1.0
        self.weights = [w / s for w in weights]
        self._update_scale(y, yhat)


class FVTGCP(BaseOCPMethod):
    """Fractional Volterra Thermodynamic Gauged Conformal Prediction reference.

    Shipped components (per the reference paper's ablation findings):
      * weighted tempered exponential memory of pinball subgradients,
      * semi-implicit Nose-Hoover information thermostat per channel,
      * asymmetric dual-channel calibration,
      * non-parametric local-variance scale estimator.

    Ablation switches:
      use_thermostat=False  -> no friction dissipation (damping disabled)
      asymmetric=False      -> single symmetric channel
      tempered_memory=False -> uniform 1/t memory average
      local_variance=False  -> global exponential scale only
    """

    name = "fvtg_cp"

    def __init__(
        self,
        alpha: float = 0.05,
        gamma_rate: float = 2.0,
        eta: float = 0.4,
        q_thermal: float = 10.0,
        decay: float = 0.99,
        bandwidth: float = 1.0,
        ema_beta: float = 0.02,
        buffer_size: int = 48,
        init_width_factor: float = 1.0,
        use_thermostat: bool = True,
        asymmetric: bool = True,
        tempered_memory: bool = True,
        local_variance: bool = True,
    ):
        self.alpha = alpha
        self.alpha_k = alpha / 2.0
        self.gamma_rate = gamma_rate
        self.retention = math.exp(-gamma_rate)
        self.eta = eta
        self.q_thermal = q_thermal
        self.decay = decay
        self.bandwidth = bandwidth
        self.ema_beta = ema_beta
        self.buffer_size = buffer_size
        self.use_thermostat = use_thermostat
        self.asymmetric = asymmetric
        self.tempered_memory = tempered_memory
        self.local_variance = local_variance
        self.t_target = -(alpha * math.log(alpha) + (1.0 - alpha) * math.log(1.0 - alpha))
        theta0 = _softplus_inv(max(1e-3, init_width_factor))
        if asymmetric:
            self.theta = {"L": theta0, "U": theta0}
            self.p = {"L": 0.0, "U": 0.0}
            self.friction = {"L": 0.0, "U": 0.0}
            self.memory = {"L": 0.0, "U": 0.0}
            self.scale_k = math.sqrt(self.alpha_k * (1.0 - self.alpha_k))
        else:
            self.theta = {"S": theta0}
            self.p = {"S": 0.0}
            self.friction = {"S": 0.0}
            self.memory = {"S": 0.0}
            self.scale_k = math.sqrt(alpha * (1.0 - alpha))
        self.buffer: list[tuple[list[float], float]] = []
        self.s_ema: float | None = None
        self.t = 0

    # ------------------------------------------------------------------ scale
    def _local_scale(self, x: list[float]) -> float:
        if self.s_ema is None:
            return 0.5
        if not self.local_variance or not self.buffer:
            return self.s_ema
        num = 0.0
        den = 0.0
        n = len(self.buffer)
        inv_2h2 = 1.0 / (2.0 * self.bandwidth * self.bandwidth)
        for i, (xi, ri) in enumerate(self.buffer):
            age = n - 1 - i
            d2 = 0.0
            for a, b in zip(xi, x):
                diff = a - b
                d2 += diff * diff
            w = (self.decay ** age) * math.exp(-d2 * inv_2h2)
            num += w * ri
            den += w
        if den <= 0 or not math.isfinite(num / den):
            return self.s_ema
        return num / den

    # ------------------------------------------------------------------ interval
    def interval(self, x: list[float], yhat: float) -> tuple[float, float]:
        s_hat = self._local_scale(x)
        if self.asymmetric:
            b_l = max(0.0, s_hat * _softplus(self.theta["L"]))
            b_u = max(0.0, s_hat * _softplus(self.theta["U"]))
        else:
            b = max(0.0, s_hat * _softplus(self.theta["S"]))
            b_l = b_u = b
        return yhat - b_l, yhat + b_u

    # ------------------------------------------------------------------ update
    def update(self, x: list[float], y: float, yhat: float, lower: float, upper: float) -> None:
        self.t += 1
        if self.asymmetric:
            e_l = 1.0 if y < lower else 0.0
            e_u = 1.0 if y > upper else 0.0
            grads = {
                "L": (e_l - self.alpha_k) / self.scale_k,
                "U": (e_u - self.alpha_k) / self.scale_k,
            }
        else:
            e = 1.0 if (y < lower or y > upper) else 0.0
            grads = {"S": (e - self.alpha) / self.scale_k}
        residual = max(abs(y - yhat), 1e-4)
        if self.s_ema is None:
            self.s_ema = residual
        else:
            self.s_ema = (1.0 - self.ema_beta) * self.s_ema + self.ema_beta * residual
        self.buffer.append((list(x), residual))
        if len(self.buffer) > self.buffer_size:
            self.buffer.pop(0)
        for key, g in grads.items():
            if self.tempered_memory:
                a = self.retention
                self.memory[key] = a * self.memory[key] + (1.0 - a) * g
            else:
                # Uniform 1/t historical average.
                self.memory[key] = self.memory[key] + (g - self.memory[key]) / float(self.t)
            if self.use_thermostat:
                self.p[key] = (self.p[key] + self.eta * self.memory[key]) / (1.0 + self.eta * self.friction[key])
                self.theta[key] = self.theta[key] + self.eta * self.p[key]
                self.friction[key] = self.friction[key] + (self.eta / self.q_thermal) * (
                    self.p[key] * self.p[key] - self.t_target
                )
            else:
                # Ablation: no thermostat dissipation (undamped integral controller).
                self.p[key] = self.p[key] + self.eta * self.memory[key]
                self.theta[key] = self.theta[key] + self.eta * self.p[key]
            # Numerical safety for long streams (does not clip normal operation).
            if self.theta[key] > 40.0:
                self.theta[key] = 40.0
            elif self.theta[key] < -30.0:
                self.theta[key] = -30.0


def make_method(name: str, options: dict[str, Any] | None = None) -> BaseOCPMethod:
    opts = options or {}
    alpha = float(opts.get("alpha", 0.05))
    if name in {"aci", "baseline"}:
        return ACI(alpha=alpha)
    if name == "decaying_aci":
        return DecayingACI(alpha=alpha)
    if name == "kt":
        return KTOCP(alpha=alpha)
    if name == "up_ocp":
        return UPOCP(alpha=alpha)
    if name == "fvtg_cp":
        return FVTGCP(
            alpha=alpha,
            use_thermostat=bool(opts.get("use_thermostat", True)),
            asymmetric=bool(opts.get("asymmetric", True)),
            tempered_memory=bool(opts.get("tempered_memory", True)),
            local_variance=bool(opts.get("local_variance", True)),
        )
    raise ValueError(f"unknown method: {name}")
