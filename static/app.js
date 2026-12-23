"use strict";

const PRESETS = {
  rare: { name: "Rare Disease X", sens: 99, spec: 95, prev: 1, result: "positive", pop: 10000 },
  covid: { name: "COVID-19 (Rapid Antigen)", sens: 80, spec: 99, prev: 2, result: "positive", pop: 10000 },
  mammogram: { name: "Breast Cancer Screening", sens: 90, spec: 92, prev: 0.8, result: "positive", pop: 10000 },
  clinic: { name: "Symptomatic Clinic Cohort", sens: 95, spec: 90, prev: 25, result: "positive", pop: 1000 },
};

const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 56; // 351.858

const state = {
  testResult: "positive",
  sequentialResults: ["positive", "positive"],
  sessionId: null,
  sessionApiKey: "",
  envKeyConfigured: false,
  backendAvailable: true,
  lastCalculation: null,
  curvePoints: [],
};

/** Exact client-side Bayes engine used automatically on static hosts (e.g. GitHub Pages). */
function _computeMetricsLocal(sens, spec, prev) {
  const pH = 1 - prev;
  const fnr = 1 - sens;
  const fpr = 1 - spec;
  const posJD = sens * prev;
  const posJH = fpr * pH;
  const posTot = posJD + posJH;
  const negJD = fnr * prev;
  const negJH = spec * pH;
  const negTot = negJD + negJH;
  const ppv = posTot > 0 ? posJD / posTot : null;
  const npv = negTot > 0 ? negJH / negTot : null;
  const lrPos = fpr > 0 ? sens / fpr : sens > 0 ? "infinite" : null;
  const lrNeg = spec > 0 ? fnr / spec : fnr > 0 ? "infinite" : null;
  return { pD: prev, pH, sens, fnr, spec, fpr, posJD, posJH, posTot, negJD, negJH, negTot, ppv, npv, pDGivenNeg: npv !== null ? 1 - npv : null, lrPos, lrNeg };
}

function _pctLocal(v, dec = 2) {
  return v === null || v === undefined ? null : `${(v * 100).toFixed(dec)}%`;
}

function computeLocalDiagnosis(inp) {
  const sens = Math.min(1, Math.max(0, inp.sensitivity / 100));
  const spec = Math.min(1, Math.max(0, inp.specificity / 100));
  const prev = Math.min(1, Math.max(0, inp.prevalence / 100));
  const m = _computeMetricsLocal(sens, spec, prev);
  const N = inp.population_size;
  const isPos = inp.test_result === "positive";
  const post = isPos ? m.ppv : m.pDGivenNeg;
  const formula = isPos
    ? "P(D | T+) = [P(T+ | D) * P(D)] / [P(T+ | D) * P(D) + P(T+ | ~D) * P(~D)]"
    : "P(D | T-) = [P(T- | D) * P(D)] / [P(T- | D) * P(D) + P(T- | ~D) * P(~D)]";
  const steps = isPos
    ? `Numerator: ${sens.toFixed(6)} * ${prev.toFixed(6)} = ${m.posJD.toFixed(6)}\nFalse Positive Term: ${m.fpr.toFixed(6)} * ${m.pH.toFixed(6)} = ${m.posJH.toFixed(6)}\nDenominator P(T+): ${m.posJD.toFixed(6)} + ${m.posJH.toFixed(6)} = ${m.posTot.toFixed(6)}\n` +
      (m.ppv !== null ? `Posterior P(D | T+) = ${m.posJD.toFixed(6)} / ${m.posTot.toFixed(6)} = ${m.ppv.toFixed(6)} (${_pctLocal(m.ppv)})` : "Posterior undefined (P(T+) = 0).")
    : `Numerator: ${m.fnr.toFixed(6)} * ${prev.toFixed(6)} = ${m.negJD.toFixed(6)}\nTrue Negative Term: ${spec.toFixed(6)} * ${m.pH.toFixed(6)} = ${m.negJH.toFixed(6)}\nDenominator P(T-): ${m.negJD.toFixed(6)} + ${m.negJH.toFixed(6)} = ${m.negTot.toFixed(6)}\n` +
      (m.pDGivenNeg !== null ? `Posterior P(D | T-) = ${m.negJD.toFixed(6)} / ${m.negTot.toFixed(6)} = ${m.pDGivenNeg.toFixed(6)} (${_pctLocal(m.pDGivenNeg)})\nNPV P(~D | T-) = ${_pctLocal(m.npv)}` : "Posterior undefined (P(T-) = 0).");
  const alert = Boolean(m.ppv !== null && m.ppv < 0.5 && sens >= 0.8 && spec >= 0.8);
  return {
    status: "success",
    disease_name: inp.disease_name,
    observed_test_result: inp.test_result,
    inputs: { sensitivity: sens, specificity: spec, prevalence: prev, false_positive_rate: m.fpr, false_negative_rate: m.fnr },
    total_probabilities: { p_positive: m.posTot, p_positive_percent: _pctLocal(m.posTot), p_negative: m.negTot, p_negative_percent: _pctLocal(m.negTot) },
    posterior_results: {
      requested_posterior_disease_probability: post,
      requested_posterior_disease_percent: _pctLocal(post),
      positive_predictive_value_ppv: m.ppv,
      positive_predictive_value_percent: _pctLocal(m.ppv),
      negative_predictive_value_npv: m.npv,
      negative_predictive_value_percent: _pctLocal(m.npv),
      residual_risk_p_disease_given_neg: m.pDGivenNeg,
      residual_risk_percent: _pctLocal(m.pDGivenNeg),
    },
    likelihood_ratios: { lr_positive: m.lrPos, lr_negative: m.lrNeg },
    natural_frequencies: {
      population_size: N,
      true_positives_tp: Math.round(N * m.posJD * 100) / 100,
      false_negatives_fn: Math.round(N * m.negJD * 100) / 100,
      false_positives_fp: Math.round(N * m.posJH * 100) / 100,
      true_negatives_tn: Math.round(N * m.negJH * 100) / 100,
      total_testing_positive: Math.round(N * m.posTot * 100) / 100,
      total_testing_negative: Math.round(N * m.negTot * 100) / 100,
    },
    formula_used: formula,
    step_by_step_calculation: steps,
    base_rate_fallacy_alert: alert,
    interpretation_note: alert
      ? "Despite high sensitivity and specificity, low disease prevalence causes false positives to outnumber true positives (base-rate fallacy), resulting in a PPV below 50%."
      : "Posterior probability reflects the updated disease likelihood after incorporating prior prevalence and test accuracy.",
  };
}

function computeLocalCurve(inp) {
  const sens = Math.min(1, Math.max(0, inp.sensitivity / 100));
  const spec = Math.min(1, Math.max(0, inp.specificity / 100));
  const pcts = [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 95];
  return pcts.map((p) => {
    const m = _computeMetricsLocal(sens, spec, p / 100);
    return { prevalence: p / 100, prevalence_percent: `${p.toFixed(2)}%`, ppv: m.ppv, ppv_percent: _pctLocal(m.ppv), npv: m.npv, npv_percent: _pctLocal(m.npv) };
  });
}

function computeLocalSequential(inp, results) {
  const sens = Math.min(1, Math.max(0, inp.sensitivity / 100));
  const spec = Math.min(1, Math.max(0, inp.specificity / 100));
  let prior = Math.min(1, Math.max(0, inp.prevalence / 100));
  const steps = [];
  results.forEach((r, i) => {
    const m = _computeMetricsLocal(sens, spec, prior);
    const post = r === "positive" ? m.ppv : m.pDGivenNeg;
    if (post === null) return;
    steps.push({ step: i + 1, test_result: r, prior_percent: _pctLocal(prior), posterior_probability: post, posterior_percent: _pctLocal(post) });
    prior = post;
  });
  return { steps, final_posterior_percent: _pctLocal(prior) };
}

const $ = (id) => document.getElementById(id);

function fmtNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 1 : 0 });
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

let toastTimer = null;
function showToast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
}

/** Lightweight safe markdown renderer for ADK agent responses. */
function renderMarkdown(raw) {
  let html = escapeHtml(raw || "");
  html = html.replace(/```([\s\S]*?)```/g, (_, code) => `<pre><code>${code.trim()}</code></pre>`);
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  const lines = html.split("\n");
  const out = [];
  let inList = false;
  for (const line of lines) {
    const m = line.match(/^\s*[-*]\s+(.*)$/);
    if (m) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${m[1]}</li>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      if (line.trim() === "") {
        out.push("");
      } else if (line.startsWith("<pre>") || line.startsWith("</pre>")) {
        out.push(line);
      } else if (/^#{1,4}\s+/.test(line)) {
        out.push(`<p><strong>${line.replace(/^#{1,4}\s+/, "")}</strong></p>`);
      } else {
        out.push(`<p>${line}</p>`);
      }
    }
  }
  if (inList) out.push("</ul>");
  return out.join("\n");
}

function getInputs() {
  return {
    sensitivity: parseFloat($("sensNum").value) || 0,
    specificity: parseFloat($("specNum").value) || 0,
    prevalence: parseFloat($("prevNum").value) || 0,
    test_result: state.testResult,
    population_size: Math.max(10, parseInt($("populationSize").value, 10) || 10000),
    is_percentage: true,
    disease_name: $("diseaseName").value.trim() || "the condition",
  };
}

function paintSliderTrack(slider, color) {
  const min = parseFloat(slider.min) || 0;
  const max = parseFloat(slider.max) || 100;
  const val = parseFloat(slider.value) || 0;
  const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  const emptyColor = getComputedStyle(document.documentElement).getPropertyValue("--border-strong").trim() || "#cbd5e1";
  slider.style.background = `linear-gradient(to right, ${color} 0%, ${color} ${pct}%, ${emptyColor} ${pct}%, ${emptyColor} 100%)`;
}

function paintAllSliders() {
  paintSliderTrack($("sensSlider"), "#0d9488");
  paintSliderTrack($("specSlider"), "#4f46e5");
  paintSliderTrack($("prevSlider"), "#d97706");
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("bayesmed_theme", theme);
  $("sunIcon").classList.toggle("hidden", theme === "dark");
  $("moonIcon").classList.toggle("hidden", theme !== "dark");
  paintAllSliders();
  if (state.curvePoints.length) {
    renderCurve(state.curvePoints, getInputs().prevalence);
  }
}

function updateStatusBadge() {
  const badge = $("agentStatusBadge");
  const text = $("agentStatusText");
  if (!state.backendAvailable) {
    badge.className = "status-badge status-warn";
    text.textContent = "Static Mode (GitHub Pages)";
  } else if (state.sessionApiKey) {
    badge.className = "status-badge status-ok";
    text.textContent = "Session Key Active";
  } else if (state.envKeyConfigured) {
    badge.className = "status-badge status-ok";
    text.textContent = ".env Key Active";
  } else {
    badge.className = "status-badge status-warn";
    text.textContent = "No API Key Set";
  }
}

async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error("Backend unavailable");
    const data = await res.json();
    state.backendAvailable = true;
    state.envKeyConfigured = Boolean(data.env_api_key_configured);
    $("modelName").textContent = data.model || "gemini-3.8-flash";
  } catch {
    state.backendAvailable = false;
    state.envKeyConfigured = false;
  }
  updateStatusBadge();
}

let updateTimer = null;
function scheduleRefresh() {
  paintAllSliders();
  clearTimeout(updateTimer);
  updateTimer = setTimeout(refreshAllCalculations, 55);
}

async function refreshAllCalculations() {
  const inputs = getInputs();
  $("fnrHint").textContent = `FNR: ${(100 - inputs.sensitivity).toFixed(1)}%`;
  $("fprHint").textContent = `FPR: ${(100 - inputs.specificity).toFixed(1)}%`;
  $("healthyHint").textContent = `Healthy: ${(100 - inputs.prevalence).toFixed(1)}%`;

  try {
    const [calcRes, curveRes, seqRes] = await Promise.all([
      fetch("/api/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inputs),
      }),
      fetch("/api/curve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sensitivity: inputs.sensitivity,
          specificity: inputs.specificity,
          is_percentage: true,
        }),
      }),
      fetch("/api/sequential", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sensitivity: inputs.sensitivity,
          specificity: inputs.specificity,
          prior_prevalence: inputs.prevalence,
          test_results: state.sequentialResults,
          is_percentage: true,
        }),
      }),
    ]);

    if (calcRes.ok) {
      const calcData = await calcRes.json();
      state.lastCalculation = calcData;
      renderCalculation(calcData);
    } else {
      throw new Error("API returned non-OK");
    }
    if (curveRes.ok) {
      const curveData = await curveRes.json();
      state.curvePoints = curveData.comparison_table || [];
      renderCurve(state.curvePoints, inputs.prevalence);
    }
    if (seqRes.ok) renderSequential(await seqRes.json());
  } catch {
    // Graceful client-side fallback for static hosting (GitHub Pages)
    state.backendAvailable = false;
    updateStatusBadge();
    const localCalc = computeLocalDiagnosis(inputs);
    state.lastCalculation = localCalc;
    renderCalculation(localCalc);
    state.curvePoints = computeLocalCurve(inputs);
    renderCurve(state.curvePoints, inputs.prevalence);
    renderSequential(computeLocalSequential(inputs, state.sequentialResults));
  }
}

/** Largest-remainder rounding so the 4 cell counts sum cleanly to 100 icons. */
function allocate100Dots(tp, fp, fn, tn) {
  const total = tp + fp + fn + tn;
  if (total <= 0) return { tp: 0, fp: 0, fn: 0, tn: 100 };
  const raw = [
    { key: "tp", val: (tp / total) * 100 },
    { key: "fp", val: (fp / total) * 100 },
    { key: "fn", val: (fn / total) * 100 },
    { key: "tn", val: (tn / total) * 100 },
  ];
  const floored = raw.map((r) => ({ ...r, int: Math.floor(r.val), rem: r.val - Math.floor(r.val) }));
  let remaining = 100 - floored.reduce((s, r) => s + r.int, 0);
  floored.sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < remaining; i++) floored[i].int += 1;
  const out = {};
  for (const r of floored) out[r.key] = r.int;
  return out;
}

function renderIconGrid(nf) {
  const counts = allocate100Dots(nf.true_positives_tp, nf.false_positives_fp, nf.false_negatives_fn, nf.true_negatives_tn);
  const grid = $("iconGrid");
  const dots = [];
  const labelMap = {
    tp: "True Positive (sick & tested +)",
    fp: "False Positive (healthy & tested +)",
    fn: "False Negative (sick & tested −)",
    tn: "True Negative (healthy & tested −)",
  };
  for (const kind of ["tp", "fp", "fn", "tn"]) {
    for (let i = 0; i < counts[kind]; i++) {
      dots.push(`<span class="person-dot ${kind}" title="${labelMap[kind]}"></span>`);
    }
  }
  grid.innerHTML = dots.join("");
}

function renderCalculation(data) {
  const p = data.posterior_results;
  const nf = data.natural_frequencies;
  const lr = data.likelihood_ratios;
  const inp = data.inputs;
  const isPos = data.observed_test_result === "positive";

  // Hero Radial Gauge
  const prob = p.requested_posterior_disease_probability ?? 0;
  const offset = GAUGE_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, prob)));
  const arc = $("gaugeArc");
  arc.setAttribute("stroke-dasharray", GAUGE_CIRCUMFERENCE.toFixed(2));
  arc.setAttribute("stroke-dashoffset", offset.toFixed(2));

  if (isPos) {
    arc.style.stroke = prob >= 0.7 ? "#0d9488" : prob >= 0.4 ? "#d97706" : "#e11d48";
  } else {
    arc.style.stroke = prob <= 0.05 ? "#0d9488" : prob <= 0.2 ? "#d97706" : "#e11d48";
  }

  $("heroKpiLabel").textContent = isPos ? "Posterior Probability · P(D | T⁺)" : "Posterior Residual Risk · P(D | T⁻)";
  $("gaugeTag").textContent = isPos ? "PPV" : "P(D|T⁻)";
  $("heroKpiValue").textContent = p.requested_posterior_disease_percent ?? "—";
  $("heroKpiSub").textContent =
    p.requested_posterior_disease_probability !== null
      ? `P = ${p.requested_posterior_disease_probability.toFixed(6)}`
      : "Undefined";

  const safeName = escapeHtml(data.disease_name);
  $("heroSentence").innerHTML = isPos
    ? `Given a <strong>positive (+)</strong> result for <strong>${safeName}</strong>, the true chance of disease is <strong>${p.requested_posterior_disease_percent ?? "undefined"}</strong>.`
    : `Given a <strong>negative (−)</strong> result for <strong>${safeName}</strong>, residual disease risk is <strong>${p.requested_posterior_disease_percent ?? "undefined"}</strong> (NPV ${p.negative_predictive_value_percent ?? "—"}).`;

  $("npvValue").textContent = p.negative_predictive_value_percent ?? "—";
  $("residualSub").textContent = `Residual risk ${p.residual_risk_percent ?? "—"}`;
  $("lrValue").textContent = typeof lr.lr_positive === "number" ? `${lr.lr_positive.toFixed(2)}×` : (lr.lr_positive ?? "—");
  $("lrNegSub").textContent = typeof lr.lr_negative === "number" ? `${lr.lr_negative.toFixed(4)}×` : (lr.lr_negative ?? "—");

  $("fallacyAlert").classList.toggle("hidden", !data.base_rate_fallacy_alert);

  // Waffle & Matrix
  $("cohortPill").textContent = `Out of ${nf.population_size.toLocaleString()} total`;
  $("tpVal").textContent = fmtNumber(nf.true_positives_tp);
  $("fpVal").textContent = fmtNumber(nf.false_positives_fp);
  $("fnVal").textContent = fmtNumber(nf.false_negatives_fn);
  $("tnVal").textContent = fmtNumber(nf.true_negatives_tn);
  renderIconGrid(nf);

  const totalPos = nf.total_testing_positive;
  $("totalPosVal").textContent = fmtNumber(totalPos);
  if (totalPos > 0) {
    const tpShare = (nf.true_positives_tp / totalPos) * 100;
    const fpShare = 100 - tpShare;
    $("tpBar").style.width = `${tpShare}%`;
    $("fpBar").style.width = `${fpShare}%`;
    $("posSplitText").textContent = `${tpShare.toFixed(1)}% TP vs ${fpShare.toFixed(1)}% FP`;
  } else {
    $("tpBar").style.width = "0%";
    $("fpBar").style.width = "0%";
    $("posSplitText").textContent = "No positive tests";
  }

  // Color-coded Bayes Equation
  $("formulaOutcomeBadge").textContent = isPos ? "Positive Test (PPV)" : "Negative Test (Residual Risk)";
  if (isPos) {
    $("eqLhs").textContent = "P(D | T⁺)";
    $("eqSymbolicNum").innerHTML = `<span class="tok-teal">P(T⁺ | D)</span> · <span class="tok-amber">P(D)</span>`;
    $("eqSymbolicDen").innerHTML = `<span class="tok-teal">P(T⁺ | D)</span> · <span class="tok-amber">P(D)</span> + <span class="tok-rose">P(T⁺ | ¬D)</span> · P(¬D)`;
    $("eqValNum").innerHTML = `<span class="tok-teal">${inp.sensitivity.toFixed(4)}</span> × <span class="tok-amber">${inp.prevalence.toFixed(4)}</span>`;
    $("eqValDen").innerHTML = `<span class="tok-teal">${inp.sensitivity.toFixed(4)}</span> × <span class="tok-amber">${inp.prevalence.toFixed(4)}</span> + <span class="tok-rose">${inp.false_positive_rate.toFixed(4)}</span> × ${(1 - inp.prevalence).toFixed(4)}`;
    $("eqFinalFrac").textContent = `${(inp.sensitivity * inp.prevalence).toFixed(6)} / ${data.total_probabilities.p_positive.toFixed(6)}`;
    $("eqFinalPct").textContent = p.positive_predictive_value_percent ?? "Undefined";
  } else {
    $("eqLhs").textContent = "P(D | T⁻)";
    $("eqSymbolicNum").innerHTML = `<span class="tok-rose">P(T⁻ | D)</span> · <span class="tok-amber">P(D)</span>`;
    $("eqSymbolicDen").innerHTML = `<span class="tok-rose">P(T⁻ | D)</span> · <span class="tok-amber">P(D)</span> + <span class="tok-teal">P(T⁻ | ¬D)</span> · P(¬D)`;
    $("eqValNum").innerHTML = `<span class="tok-rose">${inp.false_negative_rate.toFixed(4)}</span> × <span class="tok-amber">${inp.prevalence.toFixed(4)}</span>`;
    $("eqValDen").innerHTML = `<span class="tok-rose">${inp.false_negative_rate.toFixed(4)}</span> × <span class="tok-amber">${inp.prevalence.toFixed(4)}</span> + <span class="tok-teal">${inp.specificity.toFixed(4)}</span> × ${(1 - inp.prevalence).toFixed(4)}`;
    $("eqFinalFrac").textContent = `${(inp.false_negative_rate * inp.prevalence).toFixed(6)} / ${data.total_probabilities.p_negative.toFixed(6)}`;
    $("eqFinalPct").textContent = p.residual_risk_percent ?? "Undefined";
  }

  $("stepByStep").textContent = data.step_by_step_calculation;
}

function renderCurve(rows, currentPrevPct) {
  const svg = $("curveSvg");
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const gridStroke = isDark ? "#1e293b" : "#e2e8f0";
  const labelFill = isDark ? "#94a3b8" : "#64748b";

  const W = 600, H = 270;
  const padL = 48, padR = 20, padT = 20, padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (pct) => padL + (Math.min(Math.max(pct, 0), 100) / 100) * plotW;
  const yOf = (prob) => padT + (1 - Math.min(Math.max(prob, 0), 1)) * plotH;

  $("curveCurrentPill").textContent = `P(D) = ${currentPrevPct.toFixed(2)}%`;

  let gridHtml = "";
  for (const v of [0, 25, 50, 75, 100]) {
    const x = xOf(v);
    const y = yOf(v / 100);
    gridHtml += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${gridStroke}" stroke-width="1"/>`;
    gridHtml += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="${labelFill}" font-size="11" font-family="JetBrains Mono, monospace">${v}%</text>`;
    gridHtml += `<text x="${x}" y="${H - 14}" text-anchor="middle" fill="${labelFill}" font-size="11" font-family="JetBrains Mono, monospace">${v}%</text>`;
  }
  gridHtml += `<text x="${padL + plotW / 2}" y="${H - 1}" text-anchor="middle" fill="${labelFill}" font-size="10.5" font-weight="600">Disease Prevalence P(D) — click anywhere to jump</text>`;

  const ppvValid = rows.filter((r) => r.ppv !== null);
  const npvValid = rows.filter((r) => r.npv !== null);
  const ppvPts = ppvValid.map((r) => `${xOf(r.prevalence * 100).toFixed(1)},${yOf(r.ppv).toFixed(1)}`);
  const npvPts = npvValid.map((r) => `${xOf(r.prevalence * 100).toFixed(1)},${yOf(r.npv).toFixed(1)}`);

  const areaPath =
    ppvValid.length > 1
      ? `M ${xOf(ppvValid[0].prevalence * 100).toFixed(1)},${(H - padB).toFixed(1)} L ${ppvPts.join(" L ")} L ${xOf(ppvValid[ppvValid.length - 1].prevalence * 100).toFixed(1)},${(H - padB).toFixed(1)} Z`
      : "";

  const markerX = xOf(currentPrevPct);

  svg.innerHTML = `
    <defs>
      <linearGradient id="ppvGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0d9488" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#0d9488" stop-opacity="0.0"/>
      </linearGradient>
    </defs>
    ${gridHtml}
    ${areaPath ? `<path d="${areaPath}" fill="url(#ppvGrad)"/>` : ""}
    <line x1="${markerX.toFixed(1)}" y1="${padT}" x2="${markerX.toFixed(1)}" y2="${H - padB}" stroke="#d97706" stroke-width="2" stroke-dasharray="4 4"/>
    ${npvPts.length ? `<polyline fill="none" stroke="#6366f1" stroke-width="2.6" stroke-linejoin="round" points="${npvPts.join(" ")}" />` : ""}
    ${ppvPts.length ? `<polyline fill="none" stroke="#0d9488" stroke-width="3" stroke-linejoin="round" points="${ppvPts.join(" ")}" />` : ""}
    ${ppvValid.map((r) => `<circle cx="${xOf(r.prevalence * 100).toFixed(1)}" cy="${yOf(r.ppv).toFixed(1)}" r="2.8" fill="#0d9488"/>`).join("")}
  `;

  svg.onmousemove = (e) => {
    if (!rows.length) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const hoveredPct = Math.max(0.05, Math.min(99, ((relX - padL) / plotW) * 100));
    let nearest = rows[0];
    let bestDist = Infinity;
    for (const r of rows) {
      const d = Math.abs(r.prevalence * 100 - hoveredPct);
      if (d < bestDist) {
        bestDist = d;
        nearest = r;
      }
    }
    const tip = $("curveTooltip");
    tip.classList.remove("hidden");
    tip.innerHTML = `Prev: ${nearest.prevalence_percent}<br>PPV: ${nearest.ppv_percent ?? "—"} · NPV: ${nearest.npv_percent ?? "—"}`;
    tip.style.left = `${Math.min(rect.width - 175, Math.max(10, e.clientX - rect.left + 12))}px`;
    tip.style.top = `14px`;
  };
  svg.onmouseleave = () => $("curveTooltip").classList.add("hidden");

  svg.onclick = (e) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clickedPct = Math.max(0.05, Math.min(99, ((relX - padL) / plotW) * 100));
    const rounded = Math.round(clickedPct * 10) / 10;
    $("prevNum").value = rounded;
    $("prevSlider").value = Math.min(50, rounded);
    scheduleRefresh();
    showToast(`Prevalence set to ${rounded}%`);
  };
}

function renderSequential(data) {
  const container = $("seqTimeline");
  $("seqFinalPill").textContent = `Final: ${data.final_posterior_percent ?? "—"}`;
  if (!data.steps || !data.steps.length) {
    container.innerHTML = `<p class="panel-sub">Add a test result above to begin updating.</p>`;
    return;
  }
  container.innerHTML = data.steps
    .map(
      (s) => `
      <div class="seq-step">
        <div class="seq-step-top">
          <div>
            <span class="seq-badge ${s.test_result === "positive" ? "pos" : "neg"}">Test ${s.step}: ${s.test_result === "positive" ? "Positive +" : "Negative −"}</span>
            <span style="margin-left:8px; color:var(--text-soft)">Prior <strong>${s.prior_percent}</strong> → Posterior</span>
          </div>
          <span class="seq-prob">${s.posterior_percent}</span>
        </div>
        <div class="seq-meter">
          <div class="seq-meter-fill" style="width:${Math.max(1, (s.posterior_probability || 0) * 100)}%"></div>
        </div>
      </div>`
    )
    .join("");
}

function bindSliderPair(sliderId, numId, maxForSlider = 100) {
  const slider = $(sliderId);
  const num = $(numId);
  slider.addEventListener("input", () => {
    num.value = slider.value;
    scheduleRefresh();
  });
  num.addEventListener("input", () => {
    const val = parseFloat(num.value);
    if (!Number.isNaN(val)) slider.value = Math.min(maxForSlider, Math.max(0, val));
    scheduleRefresh();
  });
}

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  $("diseaseName").value = p.name;
  $("populationSize").value = p.pop;
  $("sensSlider").value = p.sens;
  $("sensNum").value = p.sens;
  $("specSlider").value = p.spec;
  $("specNum").value = p.spec;
  $("prevSlider").value = Math.min(50, p.prev);
  $("prevNum").value = p.prev;
  setTestResult(p.result);
  document.querySelectorAll(".preset-chip").forEach((c) => c.classList.toggle("active", c.dataset.preset === key));
  scheduleRefresh();
}

function setTestResult(res) {
  state.testResult = res;
  $("resPosBtn").classList.toggle("active", res === "positive");
  $("resNegBtn").classList.toggle("active", res === "negative");
}

function appendMessage(role, bodyHtml, extraClass = "", rawTextForCopy = "") {
  const box = $("chatMessages");
  const empty = box.querySelector(".empty-chat");
  if (empty) empty.remove();

  const msg = document.createElement("div");
  msg.className = `msg msg-${role} ${extraClass}`.trim();
  const avatarLabel = role === "user" ? "YOU" : "AI";
  msg.innerHTML = `
    <div class="msg-avatar">${avatarLabel}</div>
    <div class="msg-body">${bodyHtml}</div>
  `;
  if (rawTextForCopy) {
    const btn = msg.querySelector(".copy-mini-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        navigator.clipboard?.writeText(rawTextForCopy);
        showToast("Copied response to clipboard");
      });
    }
  }
  box.appendChild(msg);
  box.scrollTop = box.scrollHeight;
  return msg;
}

async function sendChatMessage(text) {
  const prompt = (text || "").trim();
  if (!prompt) return;

  appendMessage("user", `<p>${escapeHtml(prompt)}</p>`);
  $("chatInput").value = "";

  if (!state.backendAvailable) {
    appendMessage(
      "agent",
      `<p><strong>Live AI Agent needs the Python backend.</strong></p>
       <p>You're viewing the static GitHub Pages build — all interactive Bayes visualizations work offline here! To chat with the Google ADK Gemini agent, run <code>python web_app.py</code> locally (or deploy <code>web_app.py</code> to Render / Cloud Run / Railway).</p>`,
      "msg-error"
    );
    return;
  }

  $("sendBtn").disabled = true;

  const loadingEl = appendMessage("agent", `<div class="typing-dots"><span></span><span></span><span></span></div>`);

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: prompt,
        session_id: state.sessionId,
        api_key: state.sessionApiKey || null,
      }),
    });
    const data = await res.json();
    loadingEl.remove();

    if (!res.ok) {
      appendMessage(
        "agent",
        `<p><strong>Could not run agent:</strong> ${escapeHtml(data.detail || "Unknown error")}</p>`,
        "msg-error"
      );
      if ((data.detail || "").includes("GOOGLE_API_KEY")) {
        $("keyModal").classList.remove("hidden");
      }
      return;
    }

    state.sessionId = data.session_id;
    let bodyHtml = renderMarkdown(data.reply);

    const callCount = Array.isArray(data.tool_calls) ? data.tool_calls.filter((t) => t.type === "call").length : 0;
    const toolTraceHtml =
      callCount > 0
        ? `<details class="tool-trace"><summary>⚡ ${callCount} ADK tool call${callCount === 1 ? "" : "s"}</summary><pre><code>${escapeHtml(JSON.stringify(data.tool_calls, null, 2))}</code></pre></details>`
        : `<span></span>`;

    bodyHtml += `
      <div class="msg-footer">
        ${toolTraceHtml}
        <button class="copy-mini-btn" type="button">Copy</button>
      </div>
    `;
    appendMessage("agent", bodyHtml, "", data.reply);
  } catch (err) {
    loadingEl.remove();
    appendMessage("agent", `<p><strong>Network error:</strong> ${escapeHtml(err.message)}</p>`, "msg-error");
  } finally {
    $("sendBtn").disabled = false;
  }
}

function buildLabReport() {
  const d = state.lastCalculation;
  if (!d) return "";
  const nf = d.natural_frequencies;
  const p = d.posterior_results;
  return [
    `# Practical 2: Bayes' Theorem Medical Diagnostic Report`,
    `Condition: ${d.disease_name}`,
    `Observed Test Result: ${d.observed_test_result.toUpperCase()}`,
    ``,
    `## Inputs`,
    `- Sensitivity P(T+ | D): ${(d.inputs.sensitivity * 100).toFixed(2)}%`,
    `- Specificity P(T- | ~D): ${(d.inputs.specificity * 100).toFixed(2)}%`,
    `- Prevalence P(D): ${(d.inputs.prevalence * 100).toFixed(2)}%`,
    `- False Positive Rate: ${(d.inputs.false_positive_rate * 100).toFixed(2)}%`,
    `- False Negative Rate: ${(d.inputs.false_negative_rate * 100).toFixed(2)}%`,
    ``,
    `## Formula`,
    d.formula_used,
    ``,
    `## Step-by-Step Calculation`,
    d.step_by_step_calculation,
    ``,
    `## Results`,
    `- PPV P(D | T+): ${p.positive_predictive_value_percent ?? "Undefined"}`,
    `- NPV P(~D | T-): ${p.negative_predictive_value_percent ?? "Undefined"}`,
    `- Residual Risk P(D | T-): ${p.residual_risk_percent ?? "Undefined"}`,
    `- Likelihood Ratios: LR+ = ${d.likelihood_ratios.lr_positive}, LR- = ${d.likelihood_ratios.lr_negative}`,
    ``,
    `## Natural Frequencies (N = ${nf.population_size.toLocaleString()})`,
    `- True Positives (TP): ${nf.true_positives_tp}`,
    `- False Positives (FP): ${nf.false_positives_fp}`,
    `- False Negatives (FN): ${nf.false_negatives_fn}`,
    `- True Negatives (TN): ${nf.true_negatives_tn}`,
    ``,
    `Note: ${d.interpretation_note}`,
  ].join("\n");
}

function wireStarterCards() {
  document.querySelectorAll(".qp-card").forEach((btn) => {
    btn.addEventListener("click", () => sendChatMessage(btn.dataset.prompt));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const savedTheme = localStorage.getItem("bayesmed_theme") || "light";
  applyTheme(savedTheme);

  $("themeToggleBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
  });

  bindSliderPair("sensSlider", "sensNum", 100);
  bindSliderPair("specSlider", "specNum", 100);
  bindSliderPair("prevSlider", "prevNum", 50);
  $("diseaseName").addEventListener("input", scheduleRefresh);
  $("populationSize").addEventListener("input", scheduleRefresh);

  $("resPosBtn").addEventListener("click", () => {
    setTestResult("positive");
    scheduleRefresh();
  });
  $("resNegBtn").addEventListener("click", () => {
    setTestResult("negative");
    scheduleRefresh();
  });

  $("highlightPosToggle").addEventListener("change", (e) => {
    $("iconGrid").classList.toggle("focus-positives", e.target.checked);
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `tab-${target}`);
      });
    });
  });

  // Presets
  document.querySelectorAll(".preset-chip").forEach((chip) => {
    chip.addEventListener("click", () => applyPreset(chip.dataset.preset));
  });

  // Sequential tests
  $("addSeqPos").addEventListener("click", () => {
    if (state.sequentialResults.length < 6) {
      state.sequentialResults.push("positive");
      scheduleRefresh();
    }
  });
  $("addSeqNeg").addEventListener("click", () => {
    if (state.sequentialResults.length < 6) {
      state.sequentialResults.push("negative");
      scheduleRefresh();
    }
  });
  document.querySelectorAll(".seq-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sequentialResults = btn.dataset.seq.split(",").map((t) => (t === "pos" ? "positive" : "negative"));
      scheduleRefresh();
    });
  });
  $("resetSeq").addEventListener("click", () => {
    state.sequentialResults = ["positive"];
    scheduleRefresh();
  });

  // Copy Lab Report
  $("copyReportBtn").addEventListener("click", () => {
    const report = buildLabReport();
    if (!report) return;
    navigator.clipboard?.writeText(report);
    showToast("Practical 2 report copied to clipboard!");
  });

  // Ask AI Agent button
  $("sendToAgentBtn").addEventListener("click", () => {
    const inp = getInputs();
    const prompt =
      `For "${inp.disease_name}", a diagnostic test has ${inp.sensitivity}% sensitivity, ` +
      `${inp.specificity}% specificity, and ${inp.prevalence}% disease prevalence. ` +
      `A patient tested ${inp.test_result} in a cohort of ${inp.population_size.toLocaleString()} people. ` +
      `Apply Bayes' theorem step by step and explain the clinical significance.`;
    sendChatMessage(prompt);
  });

  wireStarterCards();

  $("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    sendChatMessage($("chatInput").value);
  });

  $("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage($("chatInput").value);
    }
  });

  $("clearChatBtn").addEventListener("click", () => {
    state.sessionId = null;
    $("chatMessages").innerHTML = `
      <div class="empty-chat">
        <div class="empty-icon" aria-hidden="true">✨</div>
        <h3>New diagnostic session ready</h3>
        <p>Ask any question with sensitivity, specificity, and disease prevalence.</p>
        <div class="starter-cards">
          <button class="qp-card" data-prompt="A diagnostic test has 99% sensitivity, 95% specificity, and 1% disease prevalence. The patient tested positive. Explain the exact probability they actually have the disease.">
            <strong>Classic Base-Rate Paradox</strong>
            <span>99% sens · 95% spec · 1% prev · + result</span>
          </button>
          <button class="qp-card" data-prompt="With 99% sensitivity, 95% specificity, and 1% prevalence, what is the probability of disease after two consecutive positive tests?">
            <strong>Confirmatory Double Testing</strong>
            <span>Chain two independent positive tests</span>
          </button>
        </div>
      </div>
    `;
    wireStarterCards();
  });

  // Modal
  const openModal = () => {
    $("apiKeyInput").value = state.sessionApiKey;
    $("keyModal").classList.remove("hidden");
  };
  const closeModal = () => $("keyModal").classList.add("hidden");
  $("openKeyModalBtn").addEventListener("click", openModal);
  $("agentStatusBadge").addEventListener("click", openModal);
  $("closeKeyModalBtn").addEventListener("click", closeModal);
  $("keyModal").addEventListener("click", (e) => {
    if (e.target === $("keyModal")) closeModal();
  });
  $("saveApiKeyBtn").addEventListener("click", () => {
    state.sessionApiKey = $("apiKeyInput").value.trim();
    updateStatusBadge();
    closeModal();
    showToast(state.sessionApiKey ? "API key saved for this session" : "Session key cleared");
  });
  $("clearApiKeyBtn").addEventListener("click", () => {
    state.sessionApiKey = "";
    $("apiKeyInput").value = "";
    updateStatusBadge();
    closeModal();
    showToast("Session key cleared");
  });

  paintAllSliders();
  checkHealth();
  refreshAllCalculations();
});
