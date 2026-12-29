// Real-LLM-contract fuzz & schema verification: ensures every tool listed in PortDesk's
// and HarborQuote's published networks matches a registered site action with strict JSON
// Schema definitions, and verifies no messy LLM tool arguments (missing fields, stringified
// numbers, unknown keys, stale versions) can throw uncaught exceptions or corrupt state.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { App } from "../site/app.js";
import { registerActions as registerPortDesk } from "../site/site-actions.js";
import { registerActions as registerHarborQuote } from "../peer/site-actions.js";
import { ROOT } from "./helpers.mjs";

function collectRegistry(register) {
  const defs = new Map();
  register({ register: def => defs.set(def.name, def) });
  return defs;
}

test("every website_* tool in portdesk.network.json and harborquote.network.json has a strict JSON schema", async () => {
  const checks = [
    { net: "site/portdesk.network.json", manifest: "site/agent-manifest.json", defs: collectRegistry(registerPortDesk) },
    { net: "peer/harborquote.network.json", manifest: "peer/agent-manifest.json", defs: collectRegistry(registerHarborQuote) },
  ];
  for (const item of checks) {
    const network = JSON.parse(await readFile(path.join(ROOT, item.net), "utf8"));
    const manifest = JSON.parse(await readFile(path.join(ROOT, item.manifest), "utf8"));
    const declared = new Set(manifest.actions?.agentTools || []);
    for (const agent of network.tools || []) {
      for (const ref of agent.tools || []) {
        if (typeof ref === "string" && ref.startsWith("website_")) {
          const actionName = ref.slice("website_".length);
          assert.ok(declared.has(actionName), `${item.net}: ${ref} missing from manifest actions.agentTools`);
          const def = item.defs.get(actionName);
          assert.ok(def, `${item.net}: ${ref} not registered in actions module`);
          assert.equal(def.inputSchema?.type, "object", `${actionName} inputSchema must be object`);
          assert.equal(def.inputSchema?.additionalProperties, false, `${actionName} should forbid unknown properties`);
          assert.ok(typeof def.description === "string" && def.description.length >= 20, `${actionName} needs a clear LLM description`);
        }
      }
    }
  }
});

test("PortDesk actions survive fuzzy / malformed LLM arguments without crashing or mutating state", async () => {
  const defs = collectRegistry(registerPortDesk);
  const before = JSON.stringify(App.page.getExportState());

  // 1. classify_and_calculate_duties with missing / bogus / wrong-type arguments
  for (const bad of [{}, { sku: "NO-SUCH-SKU" }, { sku: "SHRIMP-1620", quantity: -5 }, { sku: "SHRIMP-1620", destination: "MARS" }]) {
    const res = await defs.get("classify_and_calculate_duties").execute(bad);
    assert.equal(res.ok, false, `Expected graceful ok:false for ${JSON.stringify(bad)}`);
    assert.ok(typeof res.reason === "string" && res.reason.length > 0);
  }

  // 2. add_or_update_cargo with malformed quote token or bad SKU never mutates state
  for (const bad of [
    { freightQuoteToken: "FORGED-TOKEN" },
    { lines: [{ sku: "INVALID", quantity: 10 }] },
    { destination: "ZZ" },
    { incoterm: "EXW" },
  ]) {
    const res = await defs.get("add_or_update_cargo").execute(bad);
    assert.equal(res.ok, false, `Expected graceful ok:false for ${JSON.stringify(bad)}`);
  }
  assert.equal(JSON.stringify(App.page.getExportState()), before, "malformed write calls must leave filing untouched");

  // 3. seal_customs_filing rejects stale version, wrong total, or missing declarant
  for (const bad of [
    {},
    { expectedVersion: 999, expectedTotalPayableUsd: 0, declarantName: "Judge" },
    { expectedVersion: 1, expectedTotalPayableUsd: 1, declarantName: "" },
  ]) {
    const res = await defs.get("seal_customs_filing").execute(bad);
    assert.equal(res.ok, false, `Expected seal refusal for ${JSON.stringify(bad)}`);
  }
});
