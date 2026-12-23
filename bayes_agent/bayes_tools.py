"""Deterministic Bayes' theorem tools for medical diagnostic testing.

These functions are registered as tools on the Google ADK agent so that all
probabilistic calculations are exact and auditable rather than mentally
approximated by the LLM.
"""

from __future__ import annotations

from typing import Any


def _normalize_probability(value: float, name: str, is_percentage: bool) -> float:
    """Validate and convert a probability (decimal or percentage) to [0, 1]."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise ValueError(f"{name} must be a numeric value, got {type(value).__name__}.")
    prob = float(value) / 100.0 if is_percentage else float(value)
    if prob < 0.0 or prob > 1.0:
        expected_range = "[0, 100]" if is_percentage else "[0, 1]"
        raise ValueError(f"{name} must be in {expected_range}, got {value}.")
    return prob


def _compute_metrics(sensitivity: float, specificity: float, prevalence: float) -> dict[str, Any]:
    """Compute core Bayesian diagnostic metrics from normalized probabilities in [0, 1]."""
    p_disease = prevalence
    p_healthy = 1.0 - prevalence
    p_pos_given_disease = sensitivity
    p_neg_given_disease = 1.0 - sensitivity  # False Negative Rate (FNR)
    p_neg_given_healthy = specificity
    p_pos_given_healthy = 1.0 - specificity  # False Positive Rate (FPR)

    # Law of total probability
    p_pos_joint_disease = p_pos_given_disease * p_disease
    p_pos_joint_healthy = p_pos_given_healthy * p_healthy
    p_pos_total = p_pos_joint_disease + p_pos_joint_healthy

    p_neg_joint_disease = p_neg_given_disease * p_disease
    p_neg_joint_healthy = p_neg_given_healthy * p_healthy
    p_neg_total = p_neg_joint_disease + p_neg_joint_healthy

    # Posterior probabilities via Bayes' theorem
    ppv = (p_pos_joint_disease / p_pos_total) if p_pos_total > 0.0 else None
    p_healthy_given_pos = (1.0 - ppv) if ppv is not None else None

    npv = (p_neg_joint_healthy / p_neg_total) if p_neg_total > 0.0 else None
    p_disease_given_neg = (1.0 - npv) if npv is not None else None

    # Likelihood ratios
    lr_positive: float | str | None
    if p_pos_given_healthy > 0.0:
        lr_positive = p_pos_given_disease / p_pos_given_healthy
    else:
        lr_positive = "infinite" if p_pos_given_disease > 0.0 else None

    lr_negative: float | str | None
    if p_neg_given_healthy > 0.0:
        lr_negative = p_neg_given_disease / p_neg_given_healthy
    else:
        lr_negative = "infinite" if p_neg_given_disease > 0.0 else None

    return {
        "p_disease": p_disease,
        "p_healthy": p_healthy,
        "p_pos_given_disease": p_pos_given_disease,
        "p_neg_given_disease": p_neg_given_disease,
        "p_neg_given_healthy": p_neg_given_healthy,
        "p_pos_given_healthy": p_pos_given_healthy,
        "p_pos_joint_disease": p_pos_joint_disease,
        "p_pos_joint_healthy": p_pos_joint_healthy,
        "p_pos_total": p_pos_total,
        "p_neg_joint_disease": p_neg_joint_disease,
        "p_neg_joint_healthy": p_neg_joint_healthy,
        "p_neg_total": p_neg_total,
        "ppv": ppv,
        "p_healthy_given_pos": p_healthy_given_pos,
        "npv": npv,
        "p_disease_given_neg": p_disease_given_neg,
        "lr_positive": lr_positive,
        "lr_negative": lr_negative,
    }


def _pct(value: float | None, decimals: int = 2) -> str | None:
    if value is None:
        return None
    return f"{value * 100.0:.{decimals}f}%"


def calculate_bayesian_diagnosis(
    sensitivity: float,
    specificity: float,
    prevalence: float,
    test_result: str = "positive",
    population_size: int = 10000,
    is_percentage: bool = False,
    disease_name: str = "the disease",
) -> dict[str, Any]:
    """Calculate posterior disease probability using Bayes' theorem.

    Args:
        sensitivity: True positive rate P(Test+ | Disease), e.g., 0.95 (or 95 if is_percentage=True).
        specificity: True negative rate P(Test- | No Disease), e.g., 0.90 (or 90 if is_percentage=True).
        prevalence: Prior disease probability P(Disease), e.g., 0.01 (or 1 if is_percentage=True).
        test_result: Observed test outcome: "positive" or "negative".
        population_size: Hypothetical cohort size for natural-frequency breakdown (default 10,000).
        is_percentage: Set True if sensitivity, specificity, and prevalence are supplied on a 0-100 scale.
        disease_name: Optional label for the condition being tested.

    Returns:
        Structured dictionary with exact probabilities, percentages, likelihood ratios,
        natural-frequency confusion matrix, step-by-step substitution, and base-rate insight.
    """
    try:
        sens = _normalize_probability(sensitivity, "sensitivity", is_percentage)
        spec = _normalize_probability(specificity, "specificity", is_percentage)
        prev = _normalize_probability(prevalence, "prevalence", is_percentage)
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}

    normalized_result = test_result.strip().lower()
    if normalized_result in {"pos", "positive", "+"}:
        normalized_result = "positive"
    elif normalized_result in {"neg", "negative", "-"}:
        normalized_result = "negative"
    else:
        return {
            "status": "error",
            "error": f"test_result must be 'positive' or 'negative', got '{test_result}'.",
        }

    if not isinstance(population_size, int) or isinstance(population_size, bool) or population_size <= 0:
        return {
            "status": "error",
            "error": f"population_size must be a positive integer, got {population_size}.",
        }

    m = _compute_metrics(sens, spec, prev)

    # Natural frequencies in a hypothetical population of N people
    expected_diseased = population_size * m["p_disease"]
    expected_healthy = population_size * m["p_healthy"]
    tp = population_size * m["p_pos_joint_disease"]
    fn = population_size * m["p_neg_joint_disease"]
    fp = population_size * m["p_pos_joint_healthy"]
    tn = population_size * m["p_neg_joint_healthy"]

    if normalized_result == "positive":
        posterior_prob = m["ppv"]
        formula_used = (
            "P(D | T+) = [P(T+ | D) * P(D)] / "
            "[P(T+ | D) * P(D) + P(T+ | ~D) * P(~D)]"
        )
        step_by_step = (
            f"Numerator: {sens:.6f} * {prev:.6f} = {m['p_pos_joint_disease']:.6f}\n"
            f"False Positive Term: {m['p_pos_given_healthy']:.6f} * {m['p_healthy']:.6f} = {m['p_pos_joint_healthy']:.6f}\n"
            f"Denominator P(T+): {m['p_pos_joint_disease']:.6f} + {m['p_pos_joint_healthy']:.6f} = {m['p_pos_total']:.6f}\n"
            + (
                f"Posterior P(D | T+) = {m['p_pos_joint_disease']:.6f} / {m['p_pos_total']:.6f} = {m['ppv']:.6f} ({_pct(m['ppv'])})"
                if m["ppv"] is not None
                else "Posterior P(D | T+) is undefined because P(T+) = 0."
            )
        )
    else:
        posterior_prob = m["p_disease_given_neg"]
        formula_used = (
            "P(D | T-) = [P(T- | D) * P(D)] / "
            "[P(T- | D) * P(D) + P(T- | ~D) * P(~D)]"
        )
        step_by_step = (
            f"Numerator: {m['p_neg_given_disease']:.6f} * {prev:.6f} = {m['p_neg_joint_disease']:.6f}\n"
            f"True Negative Term: {spec:.6f} * {m['p_healthy']:.6f} = {m['p_neg_joint_healthy']:.6f}\n"
            f"Denominator P(T-): {m['p_neg_joint_disease']:.6f} + {m['p_neg_joint_healthy']:.6f} = {m['p_neg_total']:.6f}\n"
            + (
                f"Posterior P(D | T-) = {m['p_neg_joint_disease']:.6f} / {m['p_neg_total']:.6f} = {m['p_disease_given_neg']:.6f} ({_pct(m['p_disease_given_neg'])})\n"
                f"NPV P(~D | T-) = 1 - P(D | T-) = {m['npv']:.6f} ({_pct(m['npv'])})"
                if m["p_disease_given_neg"] is not None
                else "Posterior P(D | T-) is undefined because P(T-) = 0."
            )
        )

    base_rate_fallacy_alert = bool(
        m["ppv"] is not None and m["ppv"] < 0.5 and sens >= 0.8 and spec >= 0.8
    )

    return {
        "status": "success",
        "disease_name": disease_name,
        "observed_test_result": normalized_result,
        "inputs": {
            "sensitivity": round(sens, 6),
            "specificity": round(spec, 6),
            "prevalence": round(prev, 6),
            "false_positive_rate": round(m["p_pos_given_healthy"], 6),
            "false_negative_rate": round(m["p_neg_given_disease"], 6),
        },
        "total_probabilities": {
            "p_positive": round(m["p_pos_total"], 6),
            "p_positive_percent": _pct(m["p_pos_total"]),
            "p_negative": round(m["p_neg_total"], 6),
            "p_negative_percent": _pct(m["p_neg_total"]),
        },
        "posterior_results": {
            "requested_posterior_disease_probability": (
                round(posterior_prob, 6) if posterior_prob is not None else None
            ),
            "requested_posterior_disease_percent": _pct(posterior_prob),
            "positive_predictive_value_ppv": round(m["ppv"], 6) if m["ppv"] is not None else None,
            "positive_predictive_value_percent": _pct(m["ppv"]),
            "false_discovery_rate_p_no_disease_given_pos": (
                round(m["p_healthy_given_pos"], 6) if m["p_healthy_given_pos"] is not None else None
            ),
            "negative_predictive_value_npv": round(m["npv"], 6) if m["npv"] is not None else None,
            "negative_predictive_value_percent": _pct(m["npv"]),
            "residual_risk_p_disease_given_neg": (
                round(m["p_disease_given_neg"], 6) if m["p_disease_given_neg"] is not None else None
            ),
            "residual_risk_percent": _pct(m["p_disease_given_neg"]),
        },
        "likelihood_ratios": {
            "lr_positive": (
                round(m["lr_positive"], 4) if isinstance(m["lr_positive"], float) else m["lr_positive"]
            ),
            "lr_negative": (
                round(m["lr_negative"], 4) if isinstance(m["lr_negative"], float) else m["lr_negative"]
            ),
        },
        "natural_frequencies": {
            "population_size": population_size,
            "expected_with_disease": round(expected_diseased, 2),
            "expected_without_disease": round(expected_healthy, 2),
            "true_positives_tp": round(tp, 2),
            "false_negatives_fn": round(fn, 2),
            "false_positives_fp": round(fp, 2),
            "true_negatives_tn": round(tn, 2),
            "total_testing_positive": round(tp + fp, 2),
            "total_testing_negative": round(tn + fn, 2),
        },
        "formula_used": formula_used,
        "step_by_step_calculation": step_by_step,
        "base_rate_fallacy_alert": base_rate_fallacy_alert,
        "interpretation_note": (
            "Despite high sensitivity and specificity, low disease prevalence causes false positives "
            "to outnumber true positives (base-rate fallacy), resulting in a PPV below 50%."
            if base_rate_fallacy_alert
            else "Posterior probability reflects the updated disease likelihood after incorporating the prior prevalence and test accuracy."
        ),
    }


def calculate_sequential_tests(
    sensitivity: float,
    specificity: float,
    prior_prevalence: float,
    test_results: list[str],
    is_percentage: bool = False,
) -> dict[str, Any]:
    """Perform sequential Bayesian updating across multiple independent tests.

    Each test's posterior probability P(D | result) becomes the prior for the next test.
    Assumes conditional independence between tests given true disease status.

    Args:
        sensitivity: True positive rate P(Test+ | Disease).
        specificity: True negative rate P(Test- | No Disease).
        prior_prevalence: Initial disease prevalence P(Disease) before the first test.
        test_results: Ordered list of outcomes, e.g., ["positive", "positive"] or ["positive", "negative"].
        is_percentage: Set True if sensitivity, specificity, and prior_prevalence are on a 0-100 scale.

    Returns:
        Step-by-step Bayesian update chain and final posterior probability.
    """
    try:
        sens = _normalize_probability(sensitivity, "sensitivity", is_percentage)
        spec = _normalize_probability(specificity, "specificity", is_percentage)
        current_prior = _normalize_probability(prior_prevalence, "prior_prevalence", is_percentage)
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}

    if not test_results:
        return {"status": "error", "error": "test_results must contain at least one test outcome."}

    initial_prior = current_prior
    steps: list[dict[str, Any]] = []
    for idx, raw_result in enumerate(test_results, start=1):
        normalized_result = raw_result.strip().lower()
        if normalized_result in {"pos", "positive", "+"}:
            normalized_result = "positive"
        elif normalized_result in {"neg", "negative", "-"}:
            normalized_result = "negative"
        else:
            return {
                "status": "error",
                "error": f"test_results[{idx - 1}] must be 'positive' or 'negative', got '{raw_result}'.",
            }

        m = _compute_metrics(sens, spec, current_prior)
        posterior = m["ppv"] if normalized_result == "positive" else m["p_disease_given_neg"]
        if posterior is None:
            return {
                "status": "error",
                "error": f"Step {idx} ({raw_result}) resulted in an undefined posterior (zero-probability observation).",
            }

        steps.append(
            {
                "step": idx,
                "test_result": normalized_result,
                "prior_probability": round(current_prior, 6),
                "prior_percent": _pct(current_prior),
                "posterior_probability": round(posterior, 6),
                "posterior_percent": _pct(posterior),
            }
        )
        current_prior = posterior

    return {
        "status": "success",
        "assumption": "Tests are assumed conditionally independent given true disease status.",
        "initial_prior": round(initial_prior, 6),
        "steps": steps,
        "final_posterior_probability": round(current_prior, 6),
        "final_posterior_percent": _pct(current_prior),
    }


def sensitivity_analysis(
    sensitivity: float,
    specificity: float,
    prevalence_values: list[float],
    is_percentage: bool = False,
) -> dict[str, Any]:
    """Compare PPV and NPV across multiple disease prevalence levels.

    Args:
        sensitivity: True positive rate P(Test+ | Disease).
        specificity: True negative rate P(Test- | No Disease).
        prevalence_values: List of prevalence values to evaluate (e.g., [0.001, 0.01, 0.05, 0.2]).
        is_percentage: Set True if inputs are on a 0-100 scale.

    Returns:
        Table of PPV, NPV, P(T+), and P(D|T-) for each prevalence level.
    """
    try:
        sens = _normalize_probability(sensitivity, "sensitivity", is_percentage)
        spec = _normalize_probability(specificity, "specificity", is_percentage)
        normalized_prevs = [
            _normalize_probability(p, f"prevalence_values[{i}]", is_percentage)
            for i, p in enumerate(prevalence_values)
        ]
    except ValueError as exc:
        return {"status": "error", "error": str(exc)}

    if not normalized_prevs:
        return {"status": "error", "error": "prevalence_values must be non-empty."}

    rows: list[dict[str, Any]] = []
    for p in normalized_prevs:
        m = _compute_metrics(sens, spec, p)
        rows.append(
            {
                "prevalence": round(p, 6),
                "prevalence_percent": _pct(p),
                "ppv": round(m["ppv"], 6) if m["ppv"] is not None else None,
                "ppv_percent": _pct(m["ppv"]),
                "npv": round(m["npv"], 6) if m["npv"] is not None else None,
                "npv_percent": _pct(m["npv"]),
                "p_disease_given_neg_percent": _pct(m["p_disease_given_neg"]),
                "p_positive_total_percent": _pct(m["p_pos_total"]),
            }
        )

    return {
        "status": "success",
        "sensitivity": round(sens, 6),
        "specificity": round(spec, 6),
        "comparison_table": rows,
    }
