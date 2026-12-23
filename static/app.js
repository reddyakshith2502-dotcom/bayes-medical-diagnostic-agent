"use strict";

const PRESETS = {
  rare: { name: "Rare Disease X", sens: 99, spec: 95, prev: 1, result: "positive", pop: 10000 },
  covid: { name: "COVID-19 Rapid Antigen", sens: 80, spec: 99, prev: 2, result: "positive", pop: 10000 },
  mammogram: { name: "Screening Mammography", sens: 90, spec: 92, prev: 0.8, result: "positive", pop: 10000 },
  clinic: { name: "High-Risk Clinic Cohort", sens: 95, spec: 90, prev: 25, result: "positive", pop: 1000 },
};

const IS_STATIC_HOST = window.location.hostname.endsWith("github.io");

const state = {
  testResult: "positive",
  sequentialResults: ["positive", "positive"],
  sessionId: null,
  sessionApiKey: "",
  envKeyConfigured: false,
  backendAvailable: !IS_STATIC_HOST,
  lastCalculation: null,
  curvePoints: [],
};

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
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
}

/* Exact client-side fallback for static hosts (GitHub Pages). */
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
  const pcts = [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 95, 100];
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
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${m[1]}</li>`);
    } else {
      if (inList) { out.push("</ul>"); inList = false; }
      if (line.trim() === "") out.push("");
      else if (line.startsWith("<pre>") || line.startsWith("</pre>")) out.push(line);
      else if (/^#{1,4}\s+/.test(line)) out.push(`<p><strong>${line.replace(/^#{1,4}\s+/, "")}</strong></p>`);
      else out.push(`<p>${line}</p>`);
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
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  paintSliderTrack($("sensSlider"), isDark ? "#2dd4bf" : "#0f766e");
  paintSliderTrack($("specSlider"), isDark ? "#94a3b8" : "#334155");
  paintSliderTrack($("prevSlider"), isDark ? "#fbbf24" : "#b45309");
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("bayesmed_theme", theme);
  $("sunIcon").classList.toggle("hidden", theme === "dark");
  $("moonIcon").classList.toggle("hidden", theme !== "dark");
  paintAllSliders();
  if (state.curvePoints.length) renderCurve(state.curvePoints, getInputs().prevalence);
}

function updateStatusBadge() {
  const badge = $("agentStatusBadge");
  const text = $("agentStatusText");
  if (!state.backendAvailable) {
    badge.className = "status-pill status-warn";
    text.textContent = "Static Mode";
  } else if (state.sessionApiKey) {
    badge.className = "status-pill status-ok";
    text.textContent = "ADK Ready (Session Key)";
  } else if (state.envKeyConfigured) {
    badge.className = "status-pill status-ok";
    text.textContent = "ADK Connected";
  } else {
    badge.className = "status-pill status-warn";
    text.textContent = "API Key Required";
  }
}

async function checkHealth() {
  if (IS_STATIC_HOST) {
    state.backendAvailable = false;
    state.envKeyConfigured = false;
    updateStatusBadge();
    return;
  }
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error("Unavailable");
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
  updateTimer = setTimeout(refreshAllCalculations, 50);
}

async function refreshAllCalculations() {
  const inputs = getInputs();
  $("fnrHint").textContent = `FNR ${(100 - inputs.sensitivity).toFixed(1)}%`;
  $("fprHint").textContent = `FPR ${(100 - inputs.specificity).toFixed(1)}%`;
  $("healthyHint").textContent = `P(¬D) ${(100 - inputs.prevalence).toFixed(1)}%`;

  if (!state.backendAvailable) {
    const localCalc = computeLocalDiagnosis(inputs);
    state.lastCalculation = localCalc;
    renderCalculation(localCalc);
    state.curvePoints = computeLocalCurve(inputs);
    renderCurve(state.curvePoints, inputs.prevalence);
    renderSequential(computeLocalSequential(inputs, state.sequentialResults));
    return;
  }

  try {
    const [calcRes, curveRes, seqRes] = await Promise.all([
      fetch("/api/calculate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(inputs) }),
      fetch("/api/curve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sensitivity: inputs.sensitivity, specificity: inputs.specificity, is_percentage: true }) }),
      fetch("/api/sequential", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sensitivity: inputs.sensitivity, specificity: inputs.specificity, prior_prevalence: inputs.prevalence, test_results: state.sequentialResults, is_percentage: true }) }),
    ]);

    if (!calcRes.ok) throw new Error("Backend error");
    const calcData = await calcRes.json();
    state.lastCalculation = calcData;
    renderCalculation(calcData);

    if (curveRes.ok) {
      const curveData = await curveRes.json();
      state.curvePoints = curveData.comparison_table || [];
      renderCurve(state.curvePoints, inputs.prevalence);
    }
    if (seqRes.ok) renderSequential(await seqRes.json());
  } catch {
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
  let rem = 100 - floored.reduce((s, r) => s + r.int, 0);
  floored.sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < rem; i++) floored[i].int += 1;
  const out = {};
  for (const r of floored) out[r.key] = r.int;
  return out;
}

function renderIconGrid(nf) {
  const counts = allocate100Dots(nf.true_positives_tp, nf.false_positives_fp, nf.false_negatives_fn, nf.true_negatives_tn);
  const labelMap = {
    tp: "True Positive (sick, tested +)",
    fp: "False Positive (healthy, tested +)",
    fn: "False Negative (sick, tested −)",
    tn: "True Negative (healthy, tested −)",
  };
  const dots = [];
  for (const k of ["tp", "fp", "fn", "tn"]) {
    for (let i = 0; i < counts[k]; i++) dots.push(`<span class="person-dot ${k}" title="${labelMap[k]}"></span>`);
  }
  $("iconGrid").innerHTML = dots.join("");
  $("legTp").textContent = `${counts.tp}%`;
  $("legFp").textContent = `${counts.fp}%`;
  $("legFn").textContent = `${counts.fn}%`;
  $("legTn").textContent = `${counts.tn}%`;
}

function lrLabel(lr) {
  if (lr === "infinite") return "Conclusive";
  if (typeof lr !== "number") return "—";
  if (lr >= 10) return "Strong";
  if (lr >= 5) return "Moderate";
  if (lr >= 2) return "Small";
  return "Minimal";
}

function renderCalculation(data) {
  const p = data.posterior_results;
  const nf = data.natural_frequencies;
  const lr = data.likelihood_ratios;
  const inp = data.inputs;
  const isPos = data.observed_test_result === "positive";

  // Top KPI Strip
  const postProb = p.requested_posterior_disease_probability ?? 0;
  const deltaPp = (postProb - inp.prevalence) * 100;
  $("heroKpiLabel").textContent = isPos ? "Posterior Probability · P(D | T⁺)" : "Residual Risk · P(D | T⁻)";
  $("gaugeTag").textContent = isPos ? "PPV" : "P(D|T⁻)";
  $("gaugeTag").className = data.base_rate_fallacy_alert && isPos ? "kpi-tag warn" : "kpi-tag";
  $("heroKpiValue").textContent = p.requested_posterior_disease_percent ?? "—";
  $("priorDelta").textContent = p.requested_posterior_disease_probability !== null
    ? `${deltaPp >= 0 ? "+" : ""}${deltaPp.toFixed(2)} pp vs prior`
    : "Undefined";
  $("heroKpiSub").textContent = p.requested_posterior_disease_probability !== null ? `P = ${p.requested_posterior_disease_probability.toFixed(6)}` : "Undefined";
  $("diseaseEcho").textContent = data.disease_name;

  const meter = $("heroMeterFill");
  meter.style.width = `${Math.max(1, Math.min(100, postProb * 100))}%`;
  meter.style.background = isPos
    ? (postProb < 0.5 ? "var(--crimson)" : "var(--teal)")
    : (postProb > 0.15 ? "var(--crimson)" : "var(--teal)");

  $("npvValue").textContent = p.negative_predictive_value_percent ?? "—";
  $("residualSub").textContent = `Residual risk ${p.residual_risk_percent ?? "—"}`;
  $("lrValue").textContent = typeof lr.lr_positive === "number" ? `${lr.lr_positive.toFixed(2)}×` : (lr.lr_positive ?? "—");
  $("lrStrengthTag").textContent = lrLabel(lr.lr_positive);
  $("lrNegSub").textContent = typeof lr.lr_negative === "number" ? `LR⁻ ${lr.lr_negative.toFixed(4)}×` : `LR⁻ ${lr.lr_negative ?? "—"}`;

  $("cohortBadge").textContent = `N = ${nf.population_size.toLocaleString()}`;
  const totalPos = nf.total_testing_positive;
  const tpShare = totalPos > 0 ? (nf.true_positives_tp / totalPos) * 100 : 0;
  const fpShare = totalPos > 0 ? 100 - tpShare : 0;
  $("posPrecisionVal").textContent = totalPos > 0 ? `${tpShare.toFixed(1)}%` : "—";
  $("posCountsSub").textContent = `${fmtNumber(nf.true_positives_tp)} TP · ${fmtNumber(nf.false_positives_fp)} FP`;
  $("totalPosVal").textContent = `${fmtNumber(totalPos)} positive`;

  // Clinical Interpretation Bar
  const bar = $("interpretationBar");
  bar.className = data.base_rate_fallacy_alert ? "callout callout-warn" : "callout callout-info";
  $("calloutTitle").textContent = data.base_rate_fallacy_alert ? "Base-Rate Fallacy Notice:" : "Clinical Interpretation:";
  $("heroSentence").textContent = isPos
    ? `For ${data.disease_name}, a positive result corresponds to a ${p.requested_posterior_disease_percent ?? "undefined"} posterior probability of disease (${fmtNumber(nf.true_positives_tp)} true positives vs ${fmtNumber(nf.false_positives_fp)} false positives out of ${fmtNumber(totalPos)} positive tests).`
    : `For ${data.disease_name}, a negative result reduces disease probability to ${p.requested_posterior_disease_percent ?? "undefined"} (NPV ${p.negative_predictive_value_percent ?? "—"}).`;

  // 2x2 Contingency Table
  $("cohortSubtitle").textContent = `Expected frequencies across a cohort of ${nf.population_size.toLocaleString()} individuals.`;
  $("tblTp").textContent = fmtNumber(nf.true_positives_tp);
  $("tblFp").textContent = fmtNumber(nf.false_positives_fp);
  $("tblFn").textContent = fmtNumber(nf.false_negatives_fn);
  $("tblTn").textContent = fmtNumber(nf.true_negatives_tn);
  $("tblPosTot").textContent = fmtNumber(nf.total_testing_positive);
  $("tblNegTot").textContent = fmtNumber(nf.total_testing_negative);
  $("tblDiseaseTot").textContent = fmtNumber(nf.true_positives_tp + nf.false_negatives_fn);
  $("tblHealthyTot").textContent = fmtNumber(nf.false_positives_fp + nf.true_negatives_tn);
  $("tblGrandTot").textContent = nf.population_size.toLocaleString();
  $("tblPpv").textContent = `PPV ${p.positive_predictive_value_percent ?? "—"}`;
  $("tblNpv").textContent = `NPV ${p.negative_predictive_value_percent ?? "—"}`;
  $("tblSensSpec").textContent = `Sens ${(inp.sensitivity * 100).toFixed(1)}% · Spec ${(inp.specificity * 100).toFixed(1)}%`;

  // Distribution grid & bar
  renderIconGrid(nf);
  $("posSplitText").textContent = totalPos > 0 ? `${tpShare.toFixed(1)}% TP vs ${fpShare.toFixed(1)}% FP among positives` : "No positive tests";
  $("tpBar").style.width = `${tpShare}%`;
  $("fpBar").style.width = `${fpShare}%`;

  // Mathematical Proof
  $("formulaOutcomeBadge").textContent = isPos ? "P(D | T⁺)" : "P(D | T⁻)";
  if (isPos) {
    $("eqLhs").textContent = "P(D | T⁺)";
    $("eqSymbolicNum").innerHTML = `<span class="t-teal">P(T⁺ | D)</span> · <span class="t-amber">P(D)</span>`;
    $("eqSymbolicDen").innerHTML = `<span class="t-teal">P(T⁺ | D)</span> · <span class="t-amber">P(D)</span> + <span class="t-rose">P(T⁺ | ¬D)</span> · P(¬D)`;
    $("eqValNum").innerHTML = `<span class="t-teal">${inp.sensitivity.toFixed(4)}</span> × <span class="t-amber">${inp.prevalence.toFixed(4)}</span>`;
    $("eqValDen").innerHTML = `<span class="t-teal">${inp.sensitivity.toFixed(4)}</span> × <span class="t-amber">${inp.prevalence.toFixed(4)}</span> + <span class="t-rose">${inp.false_positive_rate.toFixed(4)}</span> × ${(1 - inp.prevalence).toFixed(4)}`;
    $("eqFinalFrac").textContent = `${(inp.sensitivity * inp.prevalence).toFixed(6)} / ${data.total_probabilities.p_positive.toFixed(6)}`;
    $("eqFinalPct").textContent = p.positive_predictive_value_percent ?? "Undefined";
  } else {
    $("eqLhs").textContent = "P(D | T⁻)";
    $("eqSymbolicNum").innerHTML = `<span class="t-rose">P(T⁻ | D)</span> · <span class="t-amber">P(D)</span>`;
    $("eqSymbolicDen").innerHTML = `<span class="t-rose">P(T⁻ | D)</span> · <span class="t-amber">P(D)</span> + <span class="t-teal">P(T⁻ | ¬D)</span> · P(¬D)`;
    $("eqValNum").innerHTML = `<span class="t-rose">${inp.false_negative_rate.toFixed(4)}</span> × <span class="t-amber">${inp.prevalence.toFixed(4)}</span>`;
    $("eqValDen").innerHTML = `<span class="t-rose">${inp.false_negative_rate.toFixed(4)}</span> × <span class="t-amber">${inp.prevalence.toFixed(4)}</span> + <span class="t-teal">${inp.specificity.toFixed(4)}</span> × ${(1 - inp.prevalence).toFixed(4)}`;
    $("eqFinalFrac").textContent = `${(inp.false_negative_rate * inp.prevalence).toFixed(6)} / ${data.total_probabilities.p_negative.toFixed(6)}`;
    $("eqFinalPct").textContent = p.residual_risk_percent ?? "Undefined";
  }
  $("stepByStep").textContent = data.step_by_step_calculation;
}

function renderCurve(rows, currentPrevPct) {
  const svg = $("curveSvg");
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const grid = isDark ? "#1e2838" : "#e2e8f0";
  const axis = isDark ? "#475569" : "#94a3b8";
  const label = isDark ? "#8b9ab2" : "#64748b";
  const teal = isDark ? "#2dd4bf" : "#0f766e";
  const slate = isDark ? "#94a3b8" : "#334155";
  const ochre = isDark ? "#fbbf24" : "#b45309";

  const W = 640, H = 280;
  const padL = 48, padR = 20, padT = 18, padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xOf = (pct) => padL + (Math.min(Math.max(pct, 0), 100) / 100) * plotW;
  const yOf = (prob) => padT + (1 - Math.min(Math.max(prob, 0), 1)) * plotH;

  $("curveCurrentPill").textContent = `P(D) = ${currentPrevPct.toFixed(2)}%`;

  let g = "";
  for (const v of [0, 25, 50, 75, 100]) {
    const x = xOf(v), y = yOf(v / 100);
    g += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${grid}" stroke-width="1"/>`;
    g += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="${label}" font-size="10.5" font-family="JetBrains Mono, monospace">${v}%</text>`;
    g += `<text x="${x}" y="${H - 16}" text-anchor="middle" fill="${label}" font-size="10.5" font-family="JetBrains Mono, monospace">${v}%</text>`;
  }
  g += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="${axis}" stroke-width="1"/>`;
  g += `<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="${axis}" stroke-width="1"/>`;
  g += `<text x="${padL + plotW / 2}" y="${H - 2}" text-anchor="middle" fill="${label}" font-size="10.5" font-weight="500">Disease Prevalence P(D)</text>`;

  const ppvValid = rows.filter((r) => r.ppv !== null);
  const npvValid = rows.filter((r) => r.npv !== null);
  const ppvPts = ppvValid.map((r) => `${xOf(r.prevalence * 100).toFixed(1)},${yOf(r.ppv).toFixed(1)}`);
  const npvPts = npvValid.map((r) => `${xOf(r.prevalence * 100).toFixed(1)},${yOf(r.npv).toFixed(1)}`);
  const markerX = xOf(currentPrevPct);

  svg.innerHTML = `
    ${g}
    <line x1="${markerX.toFixed(1)}" y1="${padT}" x2="${markerX.toFixed(1)}" y2="${H - padB}" stroke="${ochre}" stroke-width="1.6" stroke-dasharray="4 3"/>
    ${npvPts.length ? `<polyline fill="none" stroke="${slate}" stroke-width="2" stroke-linejoin="round" points="${npvPts.join(" ")}" />` : ""}
    ${ppvPts.length ? `<polyline fill="none" stroke="${teal}" stroke-width="2.4" stroke-linejoin="round" points="${ppvPts.join(" ")}" />` : ""}
    ${ppvValid.map((r) => `<circle cx="${xOf(r.prevalence * 100).toFixed(1)}" cy="${yOf(r.ppv).toFixed(1)}" r="2.5" fill="${teal}"/>`).join("")}
  `;

  svg.onmousemove = (e) => {
    if (!rows.length) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const hoveredPct = Math.max(0.05, Math.min(99, ((relX - padL) / plotW) * 100));
    let nearest = rows[0], best = Infinity;
    for (const r of rows) {
      const d = Math.abs(r.prevalence * 100 - hoveredPct);
      if (d < best) { best = d; nearest = r; }
    }
    const tip = $("curveTooltip");
    tip.classList.remove("hidden");
    tip.innerHTML = `P(D): ${nearest.prevalence_percent} · PPV: ${nearest.ppv_percent ?? "—"} · NPV: ${nearest.npv_percent ?? "—"}`;
    tip.style.left = `${Math.min(rect.width - 230, Math.max(10, e.clientX - rect.left + 12))}px`;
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
    showToast(`Prevalence updated to ${rounded}%`);
  };
}

function renderSequential(data) {
  $("seqFinalPill").textContent = `Final: ${data.final_posterior_percent ?? "—"}`;
  const tbody = $("seqTimeline");
  if (!data.steps || !data.steps.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--text-muted)">Add a test result to start sequential updating.</td></tr>`;
    return;
  }
  tbody.innerHTML = data.steps
    .map(
      (s) => `
      <tr>
        <td class="mono">${s.step}</td>
        <td><span class="outcome-chip ${s.test_result === "positive" ? "pos" : "neg"}">${s.test_result === "positive" ? "Positive (+)" : "Negative (−)"}</span></td>
        <td class="mono">${s.prior_percent}</td>
        <td class="mono"><strong>${s.posterior_percent}</strong></td>
        <td><div class="prog-track"><div class="prog-fill" style="width:${Math.max(1, (s.posterior_probability || 0) * 100)}%"></div></div></td>
      </tr>`
    )
    .join("");
}

function bindSliderPair(sliderId, numId, maxForSlider = 100) {
  const slider = $(sliderId), num = $(numId);
  slider.addEventListener("input", () => { num.value = slider.value; scheduleRefresh(); });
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
  $("sensSlider").value = p.sens; $("sensNum").value = p.sens;
  $("specSlider").value = p.spec; $("specNum").value = p.spec;
  $("prevSlider").value = Math.min(50, p.prev); $("prevNum").value = p.prev;
  setTestResult(p.result);
  document.querySelectorAll(".preset-btn").forEach((c) => c.classList.toggle("active", c.dataset.preset === key));
  scheduleRefresh();
}

function setTestResult(res) {
  state.testResult = res;
  $("resPosBtn").classList.toggle("active", res === "positive");
  $("resNegBtn").classList.toggle("active", res === "negative");
}

function appendMessage(role, bodyHtml, extraClass = "", rawTextForCopy = "") {
  const box = $("chatMessages");
  const empty = box.querySelector(".chat-empty");
  if (empty) empty.remove();

  const el = document.createElement("div");
  el.className = `msg msg-${role} ${extraClass}`.trim();
  el.innerHTML = `<span class="msg-role">${role === "user" ? "You" : "ADK Assistant"}</span><div class="msg-bubble">${bodyHtml}</div>`;
  if (rawTextForCopy) {
    const btn = el.querySelector(".copy-action");
    if (btn) btn.addEventListener("click", () => { navigator.clipboard?.writeText(rawTextForCopy); showToast("Copied response"); });
  }
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  return el;
}

async function sendChatMessage(text) {
  const prompt = (text || "").trim();
  if (!prompt) return;

  appendMessage("user", `<p>${escapeHtml(prompt)}</p>`);
  $("chatInput").value = "";

  if (!state.backendAvailable) {
    appendMessage(
      "agent",
      `<p><strong>Static deployment mode.</strong> Live Gemini ADK execution requires the Python backend (<code>python web_app.py</code> locally or deployed on Render / Cloud Run / Railway). All interactive Bayesian calculations remain fully available on this page.</p>`,
      "msg-error"
    );
    return;
  }

  $("sendBtn").disabled = true;
  const loader = appendMessage("agent", `<div class="loading-dots"><span></span><span></span><span></span></div>`);

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: prompt, session_id: state.sessionId, api_key: state.sessionApiKey || null }),
    });
    const data = await res.json();
    loader.remove();

    if (!res.ok) {
      appendMessage("agent", `<p><strong>Request failed:</strong> ${escapeHtml(data.detail || "Unknown error")}</p>`, "msg-error");
      if ((data.detail || "").includes("GOOGLE_API_KEY")) $("keyModal").classList.remove("hidden");
      return;
    }

    state.sessionId = data.session_id;
    let html = renderMarkdown(data.reply);
    const callCount = Array.isArray(data.tool_calls) ? data.tool_calls.filter((t) => t.type === "call").length : 0;
    const auditHtml = callCount > 0
      ? `<details class="tool-audit"><summary>Tool Audit (${callCount} call${callCount === 1 ? "" : "s"})</summary><pre><code>${escapeHtml(JSON.stringify(data.tool_calls, null, 2))}</code></pre></details>`
      : `<span></span>`;
    html += `<div class="msg-meta-bar">${auditHtml}<button class="copy-action" type="button">Copy</button></div>`;
    appendMessage("agent", html, "", data.reply);
  } catch (err) {
    loader.remove();
    appendMessage("agent", `<p><strong>Network error:</strong> ${escapeHtml(err.message)}</p>`, "msg-error");
  } finally {
    $("sendBtn").disabled = false;
  }
}

function buildReportText() {
  const d = state.lastCalculation;
  if (!d) return "";
  const nf = d.natural_frequencies, p = d.posterior_results;
  return [
    `BayesMed — Practical 2: Bayesian Medical Diagnostic Report`,
    `Condition: ${d.disease_name}`,
    `Observed Test Result: ${d.observed_test_result.toUpperCase()}`,
    ``,
    `Parameters`,
    `- Sensitivity P(T+ | D): ${(d.inputs.sensitivity * 100).toFixed(2)}%`,
    `- Specificity P(T- | ~D): ${(d.inputs.specificity * 100).toFixed(2)}%`,
    `- Prevalence P(D): ${(d.inputs.prevalence * 100).toFixed(2)}%`,
    `- False Positive Rate: ${(d.inputs.false_positive_rate * 100).toFixed(2)}%`,
    `- False Negative Rate: ${(d.inputs.false_negative_rate * 100).toFixed(2)}%`,
    ``,
    `Formula: ${d.formula_used}`,
    d.step_by_step_calculation,
    ``,
    `Results`,
    `- PPV P(D | T+): ${p.positive_predictive_value_percent ?? "Undefined"}`,
    `- NPV P(~D | T-): ${p.negative_predictive_value_percent ?? "Undefined"}`,
    `- Residual Risk P(D | T-): ${p.residual_risk_percent ?? "Undefined"}`,
    `- LR+: ${d.likelihood_ratios.lr_positive} | LR-: ${d.likelihood_ratios.lr_negative}`,
    ``,
    `Contingency Table (N = ${nf.population_size.toLocaleString()})`,
    `- True Positives (TP): ${nf.true_positives_tp}`,
    `- False Positives (FP): ${nf.false_positives_fp}`,
    `- False Negatives (FN): ${nf.false_negatives_fn}`,
    `- True Negatives (TN): ${nf.true_negatives_tn}`,
    ``,
    `Interpretation: ${d.interpretation_note}`,
  ].join("\n");
}

function wirePrompts() {
  document.querySelectorAll(".prompt-item").forEach((btn) => {
    btn.addEventListener("click", () => sendChatMessage(btn.dataset.prompt));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(localStorage.getItem("bayesmed_theme") || "light");
  $("themeToggleBtn").addEventListener("click", () => {
    applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  });

  bindSliderPair("sensSlider", "sensNum", 100);
  bindSliderPair("specSlider", "specNum", 100);
  bindSliderPair("prevSlider", "prevNum", 50);
  $("diseaseName").addEventListener("input", scheduleRefresh);
  $("populationSize").addEventListener("input", scheduleRefresh);

  $("resPosBtn").addEventListener("click", () => { setTestResult("positive"); scheduleRefresh(); });
  $("resNegBtn").addEventListener("click", () => { setTestResult("negative"); scheduleRefresh(); });
  $("highlightPosToggle").addEventListener("change", (e) => $("iconGrid").classList.toggle("focus-positives", e.target.checked));

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
    });
  });

  document.querySelectorAll(".preset-btn").forEach((btn) => btn.addEventListener("click", () => applyPreset(btn.dataset.preset)));

  $("addSeqPos").addEventListener("click", () => { if (state.sequentialResults.length < 6) { state.sequentialResults.push("positive"); scheduleRefresh(); } });
  $("addSeqNeg").addEventListener("click", () => { if (state.sequentialResults.length < 6) { state.sequentialResults.push("negative"); scheduleRefresh(); } });
  document.querySelectorAll(".seq-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sequentialResults = btn.dataset.seq.split(",").map((t) => (t === "pos" ? "positive" : "negative"));
      scheduleRefresh();
    });
  });
  $("resetSeq").addEventListener("click", () => { state.sequentialResults = ["positive"]; scheduleRefresh(); });

  $("copyReportBtn").addEventListener("click", () => {
    const text = buildReportText();
    if (!text) return;
    navigator.clipboard?.writeText(text);
    showToast("Report copied to clipboard");
  });

  $("downloadJsonBtn").addEventListener("click", () => {
    if (!state.lastCalculation) return;
    const blob = new Blob([JSON.stringify(state.lastCalculation, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "bayesmed_report.json";
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("Downloaded bayesmed_report.json");
  });

  $("sendToAgentBtn").addEventListener("click", () => {
    const inp = getInputs();
    sendChatMessage(
      `For "${inp.disease_name}", a diagnostic test has ${inp.sensitivity}% sensitivity, ${inp.specificity}% specificity, and ${inp.prevalence}% disease prevalence. A patient tested ${inp.test_result} in a cohort of ${inp.population_size.toLocaleString()} people. Apply Bayes' theorem step by step and explain the clinical significance.`
    );
  });

  wirePrompts();
  $("chatForm").addEventListener("submit", (e) => { e.preventDefault(); sendChatMessage($("chatInput").value); });
  $("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChatMessage($("chatInput").value); }
  });

  $("clearChatBtn").addEventListener("click", () => {
    state.sessionId = null;
    $("chatMessages").innerHTML = `
      <div class="chat-empty">
        <h3>New Session Ready</h3>
        <p>Submit a clinical scenario with sensitivity, specificity, and prevalence.</p>
        <div class="prompt-list">
          <button class="prompt-item" data-prompt="A diagnostic test has 99% sensitivity, 95% specificity, and 1% disease prevalence. The patient tested positive. Explain the exact probability they actually have the disease.">
            <span class="pi-title">Base-Rate Paradox Analysis</span>
            <span class="pi-meta">Sens 99% · Spec 95% · Prev 1% · Positive</span>
          </button>
          <button class="prompt-item" data-prompt="With 99% sensitivity, 95% specificity, and 1% prevalence, what is the probability of disease after two consecutive positive tests?">
            <span class="pi-title">Sequential Confirmatory Testing</span>
            <span class="pi-meta">Two consecutive independent positive results</span>
          </button>
        </div>
      </div>`;
    wirePrompts();
  });

  const openModal = () => { $("apiKeyInput").value = state.sessionApiKey; $("keyModal").classList.remove("hidden"); };
  const closeModal = () => $("keyModal").classList.add("hidden");
  $("openKeyModalBtn").addEventListener("click", openModal);
  $("agentStatusBadge").addEventListener("click", openModal);
  $("closeKeyModalBtn").addEventListener("click", closeModal);
  $("keyModal").addEventListener("click", (e) => { if (e.target === $("keyModal")) closeModal(); });
  $("saveApiKeyBtn").addEventListener("click", () => {
    state.sessionApiKey = $("apiKeyInput").value.trim();
    updateStatusBadge();
    closeModal();
    showToast(state.sessionApiKey ? "API key saved for session" : "Session key cleared");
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
  initCrazyBackground();
});

/* ==========================================================================
   Interactive Bayesian Constellation & Probability Wave Background
   ========================================================================== */
function initCrazyBackground() {
  const canvas = $("bgCanvas");
  const stage = document.querySelector(".bg-stage");
  const toggleBtn = $("fxToggleBtn");
  if (!canvas || !stage) return;

  const ctx = canvas.getContext("2d");
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let fxEnabled = localStorage.getItem("bayesmed_fx") !== "off" && !prefersReduced;
  let rafId = null;
  let w = 0, h = 0;

  const mouse = { x: -9999, y: -9999, active: false };
  const ripples = [];
  const nodes = [];
  const NODE_COUNT = 68;
  const LINK_DIST = 155;
  const MOUSE_DIST = 200;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function seedNodes() {
    nodes.length = 0;
    for (let i = 0; i < NODE_COUNT; i++) {
      const palette = i % 5 === 0 ? "accent" : i % 3 === 0 ? "indigo" : "teal";
      nodes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.45,
        r: 1.5 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
        type: palette,
      });
    }
  }

  function colorFor(type, isDark, alpha) {
    if (type === "accent") return isDark ? `rgba(251, 191, 36, ${alpha})` : `rgba(180, 83, 9, ${alpha})`;
    if (type === "indigo") return isDark ? `rgba(129, 140, 248, ${alpha})` : `rgba(79, 70, 229, ${alpha})`;
    return isDark ? `rgba(45, 212, 191, ${alpha})` : `rgba(13, 148, 136, ${alpha})`;
  }

  function frame(now) {
    if (!fxEnabled) return;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    ctx.clearRect(0, 0, w, h);

    // Update & draw click probability ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.r += 4.2;
      rp.alpha *= 0.962;
      if (rp.alpha < 0.02) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.strokeStyle = isDark
        ? `rgba(45, 212, 191, ${rp.alpha})`
        : `rgba(15, 118, 110, ${rp.alpha * 0.85})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Move nodes smoothly + gentle mouse pull
    for (const n of nodes) {
      n.x += n.vx;
      n.y += n.vy;
      if (n.x < -20) n.x = w + 20;
      if (n.x > w + 20) n.x = -20;
      if (n.y < -20) n.y = h + 20;
      if (n.y > h + 20) n.y = -20;

      if (mouse.active) {
        const dx = mouse.x - n.x;
        const dy = mouse.y - n.y;
        const d = Math.hypot(dx, dy);
        if (d < MOUSE_DIST && d > 1) {
          const pull = (1 - d / MOUSE_DIST) * 0.015;
          n.vx += (dx / d) * pull;
          n.vy += (dy / d) * pull;
        }
      }

      // Soft speed clamp
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > 0.9) {
        n.vx = (n.vx / speed) * 0.9;
        n.vy = (n.vy / speed) * 0.9;
      }
    }

    // Draw Bayesian network connections
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < LINK_DIST) {
          const strength = (1 - d / LINK_DIST) * (isDark ? 0.34 : 0.22);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = isDark
            ? `rgba(94, 234, 212, ${strength})`
            : `rgba(15, 118, 110, ${strength})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }
      }

      // Mouse tether lines
      if (mouse.active) {
        const dm = Math.hypot(a.x - mouse.x, a.y - mouse.y);
        if (dm < MOUSE_DIST) {
          const s = (1 - dm / MOUSE_DIST) * (isDark ? 0.55 : 0.35);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.strokeStyle = colorFor(a.type, isDark, s);
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
      }
    }

    // Draw glowing nodes
    const t = now * 0.002;
    for (const n of nodes) {
      const pulse = 0.82 + 0.18 * Math.sin(t + n.phase);
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = colorFor(n.type, isDark, isDark ? 0.85 : 0.65);
      ctx.fill();

      // Subtle halo
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * pulse * 2.8, 0, Math.PI * 2);
      ctx.fillStyle = colorFor(n.type, isDark, isDark ? 0.14 : 0.08);
      ctx.fill();
    }

    rafId = requestAnimationFrame(frame);
  }

  function applyFxState() {
    stage.classList.toggle("fx-off", !fxEnabled);
    if (toggleBtn) toggleBtn.classList.toggle("active-fx", fxEnabled);
    if (fxEnabled) {
      if (!rafId) rafId = requestAnimationFrame(frame);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
      ctx.clearRect(0, 0, w, h);
    }
  }

  window.addEventListener("resize", () => { resize(); seedNodes(); });
  window.addEventListener("mousemove", (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  });
  window.addEventListener("mouseleave", () => { mouse.active = false; });
  window.addEventListener("click", (e) => {
    if (!fxEnabled) return;
    ripples.push({ x: e.clientX, y: e.clientY, r: 8, alpha: 0.55 });
    if (ripples.length > 6) ripples.shift();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    } else if (!document.hidden && fxEnabled && !rafId) {
      rafId = requestAnimationFrame(frame);
    }
  });

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      fxEnabled = !fxEnabled;
      localStorage.setItem("bayesmed_fx", fxEnabled ? "on" : "off");
      applyFxState();
      showToast(fxEnabled ? "Interactive background enabled" : "Background FX paused");
    });
  }

  resize();
  seedNodes();
  applyFxState();
}
