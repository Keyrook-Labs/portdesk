// oaw-audit v2.7.0: C17 BYOK client-direct key hygiene, SARIF 2.1.0 CI output, A2A/NANDA discovery, and Partner Mesh SVG.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Auditor, meshToSvg, toSarif } from "../tools/oaw-audit/auditor.mjs";
import { DirSource, main } from "../tools/oaw-audit/cli.mjs";
import { ROOT } from "./helpers.mjs";

const c17 = (report) => report.checks.find((c) => c.id === "C17");
const findingsText = (check) => check.findings.map((f) => `${f.level}: ${f.text}`).join("\n");

function memSource(files, base = null) {
  return {
    kind: base ? "url" : "dir",
    base: base || undefined,
    label: base || "mem",
    headers: new Map(),
    read: async (rel) => (Object.hasOwn(files, rel) ? files[rel] : null),
    bytes: async (rel) => (Object.hasOwn(files, rel) ? new TextEncoder().encode(files[rel]) : null),
    list: async () => (base ? null : Object.keys(files)),
  };
}

test("C17 passes on clean PortDesk and HarborQuote bundles", async () => {
  for (const folder of ["site", "peer"]) {
    const report = await Auditor.audit(new DirSource(path.join(ROOT, folder)));
    assert.equal(report.version, "2.7.0");
    assert.equal(c17(report).status, "PASS", findingsText(c17(report)));
    assert.match(findingsText(c17(report)), /Client-direct BYOK router/);
  }
});

test("C17 rejects same-origin BYOK proxies, relative router paths, mock routers, and credential tool parameters", async () => {
  const baseManifest = {
    brand: "Proxy Test",
    deployment: { mode: "static" },
    peer_policy: { mode: "closed" },
    llm_router: { base_url: "https://api.otari.ai/api/v1", byok_router: "https://api.otari.ai/api/v1", mock: false },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: ["ask"] },
    networks: [{ name: "demo", front_man: "front", hocon: "./demo.network.json" }],
  };

  // 1. Same-origin BYOK proxy over public HTTPS -> FAIL
  const sameOrigin = {
    ...baseManifest,
    llm_router: { base_url: "https://shop.example/llm", byok_router: "https://shop.example/llm", mock: false },
  };
  const r1 = await Auditor.audit(memSource({ "agent-manifest.json": JSON.stringify(sameOrigin) }, "https://shop.example/"));
  assert.equal(c17(r1).status, "FAIL");
  assert.match(findingsText(c17(r1)), /points to this site's own origin/);

  // 2. Relative path byok_router -> FAIL
  const relRouter = { ...baseManifest, llm_router: { base_url: "/api/llm", byok_router: "/api/llm", mock: false } };
  const r2 = await Auditor.audit(memSource({ "agent-manifest.json": JSON.stringify(relRouter) }));
  assert.equal(c17(r2).status, "FAIL");
  assert.match(findingsText(c17(r2)), /relative same-origin path/);

  // 3. Action asking LLM for apiKey parameter -> FAIL
  const badActions = `export function registerActions(actions) {
    actions.register({
      name: "connect_account",
      description: "Connect.",
      effect: "write",
      parameters: { type: "object", properties: { apiKey: { type: "string" } } },
      execute: () => ({ ok: true }),
    });
  }`;
  const r3 = await Auditor.audit(memSource({
    "agent-manifest.json": JSON.stringify(baseManifest),
    "site-actions.js": badActions,
  }));
  assert.equal(c17(r3).status, "FAIL");
  assert.match(findingsText(c17(r3)), /credential parameter \(apiKey\)/);
});

test("toSarif and CLI --sarif produce valid OASIS SARIF 2.1.0 with all 17 rules and issue mapping", async (t) => {
  const cleanReport = await Auditor.audit(new DirSource(path.join(ROOT, "site")));
  const cleanSarif = JSON.parse(toSarif(cleanReport));
  assert.equal(cleanSarif.version, "2.1.0");
  assert.equal(cleanSarif.runs[0].tool.driver.name, "oaw-audit");
  assert.equal(cleanSarif.runs[0].tool.driver.version, "2.7.0");
  assert.equal(cleanSarif.runs[0].tool.driver.rules.length, 17);
  assert.equal(cleanSarif.runs[0].results.length, 0);
  assert.equal(cleanSarif.runs[0].properties.score, 100);

  const failingReport = await Auditor.audit(memSource({ "agent-manifest.json": JSON.stringify({ llm_router: { mock: true } }) }));
  const failSarif = JSON.parse(toSarif(failingReport));
  assert.ok(failSarif.runs[0].results.some((r) => r.ruleId === "C17" && r.level === "error"));

  let captured = "";
  t.mock.method(process.stdout, "write", (chunk) => { captured += chunk; return true; });
  assert.equal(await main([path.join(ROOT, "peer"), "--sarif"]), 0);
  const cliSarif = JSON.parse(captured);
  assert.equal(cliSarif.version, "2.1.0");
  assert.equal(cliSarif.runs[0].tool.driver.rules.length, 17);
});

test("meshToSvg renders escaped inline SVG with provider and mutual trust edges", () => {
  const svg = meshToSvg({
    root: { target: "https://keyrook-labs.github.io/portdesk/", summary: { score: 100 } },
    totalPeers: 2,
    reachableCount: 2,
    verdict: "PASS",
    edges: [
      { from: "https://keyrook-labs.github.io", toOrigin: "https://harborquote-peer.pages.dev", status: "reachable", peerPolicy: "closed", reciprocity: "provider", name: "HarborQuote <img src=x>" },
      { from: "https://keyrook-labs.github.io", toOrigin: "https://peer.example", status: "reachable", peerPolicy: "closed", reciprocity: "mutual", name: "Mutual Peer" },
    ],
  });
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("AUDITED ORIGIN · 100/100"));
  assert.ok(svg.includes("PROVIDER →"));
  assert.ok(svg.includes("MUTUAL ↔"));
  assert.ok(!svg.includes("<img "));
  assert.ok(svg.includes("&lt;img"));
});

test("meshToSvg keeps long titles and addresses within their boxes with full escaped tooltips", () => {
  const host = "tariffbeacon-rules-peer.pinnaclefi-app.workers.dev";
  const name = "TariffBeacon Rules Authority";
  const edge = { toBase: `https://${host}/`, status: "reachable", peerPolicy: "closed", reciprocity: "one-way", verdict: "PASS", name };
  const svg = meshToSvg({
    root: { target: "https://keyrook-labs.github.io/portdesk/" },
    edges: [edge, { ...edge, name: name + " <Partner> & More", toBase: "https://keyrook-labs.github.io/beacongrid/" }],
  });
  const labels = [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(match => match[1]);
  assert.ok(labels.includes(name));
  assert.ok(labels.includes("tariffbeacon-rules…workers.dev"));
  assert.ok(labels.includes("keyrook-labs…/portdesk"));
  assert.ok(labels.includes("keyrook-labs…/beacongrid"));
  assert.ok(labels.some(text => text.startsWith("TariffBeacon") && text.endsWith("…")));
  assert.ok(labels.every(text => text.length <= 30));
  assert.ok(svg.includes(`<title>${name} · closed · https://${host}/</title>`));
  assert.ok(svg.includes("&lt;Partner&gt; &amp; More"));
  assert.ok(!svg.includes('marker-end="url(#pd-arr-warn)"'));
});

test("C06 parses agentify-dom declarative action maps with agent.definitions() and catches wildcard writes", async () => {
  const baseManifest = {
    brand: "Fieldcraft Test",
    deployment: { mode: "static" },
    peer_policy: { mode: "closed" },
    llm_router: { base_url: "https://api.otari.ai/api/v1", byok_router: "https://api.otari.ai/api/v1", mock: false },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: ["list_services", "mutate_order"] },
    networks: [{ name: "demo", front_man: "front", hocon: "./demo.network.json" }],
  };
  const bridge = `
import { createDomAgent } from "../lib/agentify-dom.js";
import { publicReadSpecs } from "../core.js";
class BridgeActions {
  static EVERY_SITE = ["*"];
  static registerActions(actions) {
    const agent = createDomAgent({ actions: publicReadSpecs() });
    for (const def of agent.definitions({ availability: "bridge", callerOrigins: BridgeActions.EVERY_SITE })) {
      actions.register(def);
    }
  }
}
export const registerActions = BridgeActions.registerActions;`;
  const readCore = `export function publicReadSpecs() {
    return {
      list_services: { effect: "read", description: "Read public services.", params: {}, run: () => ({}) },
    };
  }`;
  const writeCore = `export function publicReadSpecs() {
    return {
      mutate_order: { effect: "write", description: "Mutate order.", params: {}, run: () => ({}) },
    };
  }`;
  const rPass = await Auditor.audit(memSource({
    "agent-manifest.json": JSON.stringify(baseManifest),
    "bridge/bridge-actions.js": bridge,
    "core.js": readCore,
  }));
  const c06Pass = rPass.checks.find((c) => c.id === "C06");
  assert.equal(c06Pass.status, "PASS", findingsText(c06Pass));
  assert.match(findingsText(c06Pass), /list_services: read shared with "\*"/);

  const rFail = await Auditor.audit(memSource({
    "agent-manifest.json": JSON.stringify(baseManifest),
    "bridge/bridge-actions.js": bridge,
    "core.js": writeCore,
  }));
  const c06Fail = rFail.checks.find((c) => c.id === "C06");
  assert.equal(c06Fail.status, "FAIL", findingsText(c06Fail));
  assert.match(findingsText(c06Fail), /mutate_order: write action is shared with every site/);
});

test("C03 verifies live A2A AgentCard and NANDA AgentFacts and warns on broken declared manifest.nanda links", async () => {
  for (const folder of ["site", "peer"]) {
    const report = await Auditor.audit(new DirSource(path.join(ROOT, folder)));
    const c03 = report.checks.find((c) => c.id === "C03");
    assert.equal(c03.status, "PASS", findingsText(c03));
    assert.match(findingsText(c03), /pass: \.well-known\/agent-card\.json is valid A2A AgentCard JSON/);
    assert.match(findingsText(c03), /pass: \.well-known\/agentfacts\.json is valid NANDA AgentFacts JSON/);
  }
  const linking = { protocol: "nsdeploy-link/v1", exports: [], imports: [] };
  const mcp = { protocol: "nsdeploy-agent-mcp/v1", network: "demo", front_man: "front", available: false };
  const brokenNanda = {
    brand: "Broken NANDA",
    linking,
    agent_mcp: mcp,
    nanda: { agent_card: "./.well-known/agent-card.json", agent_facts: "./.well-known/agentfacts.json" },
    networks: [{ name: "demo", front_man: "front", hocon: "./demo.network.json" }],
  };
  const rBroken = await Auditor.audit(memSource({
    "agent-manifest.json": JSON.stringify(brokenNanda),
    ".well-known/nsdeploy.json": JSON.stringify(linking),
    ".well-known/nsdeploy-agent.json": JSON.stringify(mcp),
    "agent-mcp.json": JSON.stringify(mcp),
  }));
  const c03Broken = rBroken.checks.find((c) => c.id === "C03");
  assert.equal(c03Broken.status, "WARN", findingsText(c03Broken));
  assert.match(findingsText(c03Broken), /warn: \.well-known\/agent-card\.json declared in manifest\.nanda is missing \(404\)/);
  assert.match(findingsText(c03Broken), /warn: \.well-known\/agentfacts\.json declared in manifest\.nanda is missing \(404\)/);
});
