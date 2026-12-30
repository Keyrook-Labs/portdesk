import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildReadinessReport, evaluateFreightPeer, REQUIRED_FREIGHT_ACTIONS } from "../site/join.js";
import { Auditor } from "../tools/oaw-audit/auditor.mjs";
import { DirSource } from "../tools/oaw-audit/cli.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("HarborQuote reference peer passes PortDesk Open Freight Peer compatibility check", async () => {
  const peerDir = path.join(ROOT, "peer");
  const report = await Auditor.audit(new DirSource(peerDir));
  const bridgeSrc = await readFile(path.join(peerDir, "bridge/bridge-actions.js"), "utf8");
  const verdict = evaluateFreightPeer(report, bridgeSrc);
  assert.equal(verdict.tier, "ready");
  assert.equal(verdict.oawScore, 100);
  assert.deepEqual(verdict.missingRequired, []);
  assert.ok(verdict.checks.every(c => c.status === "PASS"));
});

test("A generic OAW site missing freight actions is flagged blocked on FP-3", () => {
  const syntheticReport = {
    summary: { score: 85, status: "WARN" },
    checks: [
      { id: "C01", status: "PASS", detail: "ok" },
      { id: "C02", status: "PASS", detail: "ok" },
      { id: "C05", status: "PASS", detail: "ok" },
      { id: "C06", status: "PASS", detail: "read-only *" },
      { id: "C13", status: "PASS", detail: "clean" },
      { id: "C16", status: "WARN", detail: "no attestation" },
    ],
  };
  const verdict = evaluateFreightPeer(syntheticReport, 'actions.register({ name: "list_books", effect: "read" })');
  assert.equal(verdict.tier, "blocked");
  assert.deepEqual(verdict.missingRequired, [...REQUIRED_FREIGHT_ACTIONS]);
  assert.equal(verdict.checks.find(c => c.id === "FP-3").status, "FAIL");
});

test("A custom third-party bridge exposing required freight actions without attestation yields partial", () => {
  const report = {
    summary: { score: 97, status: "WARN" },
    checks: [
      { id: "C01", status: "PASS", detail: "ok" },
      { id: "C02", status: "PASS", detail: "ok" },
      { id: "C05", status: "PASS", detail: "ok" },
      { id: "C06", status: "PASS", detail: "read-only *" },
      { id: "C13", status: "PASS", detail: "clean" },
      { id: "C16", status: "WARN", detail: "no attestation.json" },
    ],
  };
  const src = `
    actions.register({ name: "get_carrier_lanes", effect: "read", callerOrigins: ["*"] });
    actions.register({ name: "quote_freight_shipment", effect: "read", callerOrigins: ["*"] });
  `;
  const verdict = evaluateFreightPeer(report, src);
  assert.equal(verdict.tier, "partial");
  assert.equal(verdict.checks.find(c => c.id === "FP-3").status, "PASS");
  assert.equal(verdict.checks.find(c => c.id === "FP-5").status, "WARN");
});

test("PortDesk site includes Open Graph tags and join.html protocol link", async () => {
  const html = await readFile(path.join(ROOT, "site/index.html"), "utf8");
  assert.match(html, /property="og:image"/);
  assert.match(html, /href="join\.html"/);
});

test("oaw-audit C02 rejects malformed non-string/null tool references per upstream agentic-web #420/#421", async () => {
  const files = {
    "agent-manifest.json": JSON.stringify({
      brand: "BadRef",
      networks: [{ name: "bad", hocon: "bad.network.json", front_man: "front" }],
      actions: { agentTools: [] },
    }),
    "bad.network.json": JSON.stringify({
      llm_config: { model_name: "gpt-4o-mini" },
      tools: [{ name: "front", instructions: "ok", tools: [42, null, true] }],
    }),
  };
  const mem = {
    kind: "mem",
    label: "mem://badref",
    async read(rel) { return Object.hasOwn(files, rel) ? files[rel] : null; },
    async bytes(rel) { return Object.hasOwn(files, rel) ? new TextEncoder().encode(files[rel]) : null; },
    async list() { return null; },
  };
  const report = await Auditor.audit(mem);
  const c02 = report.checks.find(c => c.id === "C02");
  assert.equal(c02.status, "FAIL");
  assert.ok(c02.findings.some(f => f.level === "fail" && /#420\/#421/.test(f.text)));
});

test("join readiness report schema & 17-check AuditorPanel heatmap strip exist", async () => {
  const verdict = evaluateFreightPeer({ summary: { score: 100, status: "PASS" }, checks: [] }, "");
  const doc = buildReadinessReport("https://harborquote-peer.pages.dev/", verdict);
  assert.equal(doc.schema, "portdesk.peer-readiness/v1");
  assert.equal(doc.targetUrl, "https://harborquote-peer.pages.dev/");
  assert.equal(doc.oawAudit.score, 100);
  const panelSrc = await readFile(path.join(ROOT, "site/auditor-panel.js"), "utf8");
  assert.match(panelSrc, /static heatmapStrip\(/);
});
