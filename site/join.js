// Live Freight Peer Compatibility Tester for PortDesk's Open Freight Peer Protocol.
// Evaluates any live Open Agentic Website directly in the browser using oaw-audit 2.6.
import { Auditor, UrlSource } from "./vendor/oaw-audit/auditor.mjs";

export const REQUIRED_FREIGHT_ACTIONS = Object.freeze(["get_carrier_lanes", "quote_freight_shipment"]);
export const OPTIONAL_FREIGHT_ACTIONS = Object.freeze(["quote_voyage", "check_port_congestion"]);

/**
 * Evaluate a completed oaw-audit report plus optional bridge source against the
 * PortDesk Open Freight Peer Protocol contract.
 *
 * :param report: Result of Auditor.audit(source).
 * :param bridgeSource: Raw text of bridge/bridge-actions.js (or null if absent).
 * :return: Structured readiness summary with per-requirement statuses.
 */
export function evaluateFreightPeer(report, bridgeSource = "") {
  const byId = new Map((report?.checks || []).map(check => [check.id, check]));
  const src = String(bridgeSource || "");
  const declaredActions = new Set();
  for (const m of src.matchAll(/\bname\s*:\s*["']([a-z0-9_]+)["']/gi)) declaredActions.add(m[1]);
  for (const m of src.matchAll(/\b([a-z][a-z0-9_]+)\s*:\s*\{[^{}]{0,240}\beffect\s*:\s*["'](read|write|irreversible)["']/gi)) declaredActions.add(m[1]);
  // Also recognize HarborQuote's QuoteActions helper when bridge delegates cleanly to quote-actions.js
  const hasQuoteModule = /QuoteActions\.definitions/.test(src);

  const missingRequired = REQUIRED_FREIGHT_ACTIONS.filter(name => !declaredActions.has(name) && !hasQuoteModule);
  const optionalFound = OPTIONAL_FREIGHT_ACTIONS.filter(name => declaredActions.has(name) || hasQuoteModule);

  const manifestOk = byId.get("C01")?.status === "PASS" && byId.get("C02")?.status === "PASS";
  const bridgeCheck = byId.get("C05");
  const scopeCheck = byId.get("C06");
  const attestCheck = byId.get("C16");
  const injectionCheck = byId.get("C13");

  const checks = [
    {
      id: "FP-1",
      label: "OAW Manifest & Network (C01–C02)",
      status: manifestOk ? "PASS" : "FAIL",
      detail: manifestOk ? "Public manifest and resolved .network.json readable cross-origin." : (byId.get("C01")?.detail || byId.get("C02")?.detail || "Manifest or network failed validation."),
    },
    {
      id: "FP-2",
      label: "Read-Only Action Bridge & callerOrigins (C05–C06)",
      status: bridgeCheck?.status === "PASS" && scopeCheck?.status === "PASS" ? "PASS" : (scopeCheck?.status === "FAIL" || bridgeCheck?.status === "FAIL" ? "FAIL" : "WARN"),
      detail: `${bridgeCheck?.status || "N/A"} bridge · ${scopeCheck?.status || "N/A"} callerOrigins (${scopeCheck?.detail || "no detail"}).`,
    },
    {
      id: "FP-3",
      label: "PortDesk Freight Action Contract",
      status: missingRequired.length === 0 ? "PASS" : "FAIL",
      detail: missingRequired.length === 0
        ? `Exposes required read actions (${REQUIRED_FREIGHT_ACTIONS.join(", ")})${optionalFound.length ? ` + ${optionalFound.length} optional.` : "."}`
        : `Missing required freight actions: ${missingRequired.join(", ")}.`,
    },
    {
      id: "FP-4",
      label: "Prompt-Injection & Hidden-Unicode Hygiene (C13)",
      status: injectionCheck?.status || "WARN",
      detail: injectionCheck?.detail || "C13 not evaluated.",
    },
    {
      id: "FP-5",
      label: "ECDSA P-256 Publisher Attestation (C16)",
      status: attestCheck?.status || "WARN",
      detail: attestCheck?.detail || "No signed attestation.json verified.",
    },
  ];

  const fails = checks.filter(c => c.status === "FAIL").length;
  const warns = checks.filter(c => c.status === "WARN").length;
  const tier = fails === 0 && warns === 0 ? "ready" : (missingRequired.length > 0 || !manifestOk || scopeCheck?.status === "FAIL" ? "blocked" : "partial");
  const headline = tier === "ready"
    ? "COMPATIBLE FREIGHT PEER · READY FOR PORTDESK CORRIDOR"
    : tier === "partial"
      ? "PARTIALLY COMPATIBLE · REVIEW WARNINGS BEFORE CONNECTING"
      : "NOT YET FREIGHT-PEER COMPATIBLE · SEE MISSING REQUIREMENTS";

  return {
    tier,
    headline,
    oawScore: report?.summary?.score ?? 0,
    oawStatus: report?.summary?.status ?? "FAIL",
    missingRequired,
    optionalFound,
    checks,
  };
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

export function buildReadinessReport(url, verdict) {
  return {
    schema: "portdesk.peer-readiness/v1",
    generatedAt: new Date().toISOString(),
    targetUrl: String(url || ""),
    tier: verdict.tier,
    headline: verdict.headline,
    oawAudit: { score: verdict.oawScore, status: verdict.oawStatus },
    missingRequired: verdict.missingRequired,
    optionalFound: verdict.optionalFound,
    checks: verdict.checks,
  };
}

function renderResult(url, verdict) {
  const wrap = el("div");
  const badgeClass = verdict.tier === "ready" ? "pass" : verdict.tier === "partial" ? "warn" : "fail";
  const exportJson = () => {
    const payload = JSON.stringify(buildReadinessReport(url, verdict), null, 2) + "\n";
    const blob = new Blob([payload], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = "portdesk-peer-readiness.json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  wrap.append(
    el("div", { class: "join-verdict", "data-tier": verdict.tier },
      el("div", {},
        el("strong", {}, verdict.headline),
        el("div", { class: "fine mono" }, `${url} · oaw-audit ${verdict.oawScore}/100 (${verdict.oawStatus})`),
      ),
      el("div", { class: "join-verdict-right" },
        el("button", { type: "button", class: "button-outline small", id: "export-readiness-json", onclick: exportJson }, "Export (.json)"),
        el("span", { class: `join-badge ${badgeClass}` }, verdict.tier.toUpperCase()),
      ),
    ),
    el("div", { class: "join-heat", role: "img", "aria-label": `${verdict.checks.filter(c => c.status === "PASS").length}/${verdict.checks.length} freight peer checks passing` },
      ...verdict.checks.map(c =>
        el("span", { class: `join-heat-cell ${c.status.toLowerCase()}`, title: `${c.id}: ${c.label} (${c.status})` }, `${c.id} · ${c.status}`),
      ),
    ),
    el("table", { class: "join-checks" },
      el("thead", {}, el("tr", {}, el("th", {}, "Check"), el("th", {}, "Status"), el("th", {}, "Evidence"))),
      el("tbody", {}, ...verdict.checks.map(c =>
        el("tr", {},
          el("td", {}, el("strong", { class: "mono" }, `${c.id} `), c.label),
          el("td", {}, el("span", { class: `join-badge ${c.status.toLowerCase()}` }, c.status)),
          el("td", {}, c.detail),
        ),
      )),
    ),
  );
  return wrap;
}

if (typeof document !== "undefined" && document.getElementById("join-form")) {
  const form = document.getElementById("join-form");
  const input = document.getElementById("join-url");
  const results = document.getElementById("join-results");
  const copyBtn = document.getElementById("copy-snippet");
  const snippet = document.getElementById("peer-snippet");

  let runId = 0;
  const runCheck = async url => {
    input.value = url;
    const ticket = ++runId;
    results.replaceChildren(el("p", { class: "fine" }, `Probing ${url} directly from browser…`));
    try {
      const source = await UrlSource.resolve(url);
      const [report, bridgeSource] = await Promise.all([
        Auditor.audit(source),
        source.read("bridge/bridge-actions.js").catch(() => ""),
      ]);
      if (ticket !== runId) return;
      const verdict = evaluateFreightPeer(report, bridgeSource);
      results.replaceChildren(renderResult(url, verdict));
    } catch (error) {
      if (ticket !== runId) return;
      results.replaceChildren(el("p", { class: "form-error", role: "alert" }, `Could not probe ${url}: ${error.message}`));
    }
  };

  form.addEventListener("submit", event => {
    event.preventDefault();
    runCheck(input.value.trim());
  });
  for (const btn of document.querySelectorAll("[data-peer]")) {
    btn.addEventListener("click", () => runCheck(btn.dataset.peer));
  }
  copyBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(snippet.textContent);
      copyBtn.textContent = "Copied!";
      setTimeout(() => { copyBtn.textContent = "Copy snippet"; }, 1800);
    } catch {
      copyBtn.textContent = "Select & copy";
    }
  });

  runCheck(input.value.trim());
}
