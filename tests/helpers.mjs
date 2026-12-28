// Shared helpers for the PortDesk and HarborQuote tests. They build the runtime objects
// the browser would build (the runtime's ActionRegistry, AgentNetwork and runner) and
// drive them with a scripted model, so no LLM provider is called.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ActionRegistry } from "../site/runtime/actions.js";
import { AgentNetwork } from "../site/runtime/kernel.js";
import { TraceBus } from "../site/runtime/trace.js";
import { FreightEngine } from "../peer/freight-engine.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SITE_BASE = "http://127.0.0.1:8080";
export const PEER_BASE = "http://localhost:8081";
// A Tuesday, so sailing dates can be worked out by hand.
export const FIXED_NOW = new Date(2026, 2, 10, 9, 0, 0);
export const fixedClock = () => new Date(FIXED_NOW);

export async function readJson(rel) {
  return JSON.parse(await readFile(path.join(ROOT, rel), "utf8"));
}

/**
 * Load a site's published network and manifest.
 *
 * :param folder: "site" or "peer".
 * :param name: The network name.
 * :return: {config, manifest, network}.
 */
export async function loadNetwork(folder, name) {
  const config = await readJson(`${folder}/${name}.network.json`);
  const manifest = await readJson(`${folder}/agent-manifest.json`);
  return { config, manifest, network: new AgentNetwork(config, name) };
}

/**
 * A runtime registry with an actions module registered under a scope.
 *
 * :param registerActions: The module's registerActions.
 * :param scope: {base, network}.
 * :return: A promise of the registry.
 */
export async function registryWith(registerActions, scope) {
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, scope) });
  return registry;
}

/**
 * Run one action through the registry, as the runtime does.
 *
 * :param registry: The registry.
 * :param scope: Its scope.
 * :param name: The action name.
 * :param args: The arguments.
 * :param confirm: The confirmation callback.
 * :return: A promise of the receipt (null when declined).
 */
export async function runAction(registry, scope, name, args = {}, confirm = async () => true) {
  const entry = registry.catalog(scope).find(item => item.name === name);
  if (!entry) {
    throw new Error(`No action ${name}`);
  }
  const plan = registry.prepare({ kind: "action", action: entry.ref, arguments: args });
  const receipts = await registry.execute(plan, confirm, `test-${name}-${Math.random()}`);
  return receipts ? receipts[0] : null;
}

/**
 * The runner context the engine would pass to runAgent.
 */
export function runnerContext(loaded, registry, model, base, confirm) {
  return {
    network: loaded.network,
    manifest: loaded.manifest,
    actions: registry,
    baseOrigin: base,
    displayOrigin: new URL(base).host,
    trace: new TraceBus(),
    isTop: true,
    frontMan: loaded.network.findFrontMan(),
    history: [],
    llm: model,
    confirmWebsiteActions: confirm,
  };
}

/**
 * A quote token for a desk's current cargo, from HarborQuote's own engine.
 *
 * :param desk: A ClearanceDesk.
 * :param mode: "OCEAN", "LCL" or "AIR".
 * :param now: The quote date.
 * :return: The quote.
 */
export function quoteFor(desk, mode = "OCEAN", now = FIXED_NOW) {
  const request = desk.freightRequest(mode);
  return FreightEngine.quote(request.args, now);
}

/**
 * Bring a desk to a state where sealing would succeed.
 *
 * :param desk: A ClearanceDesk.
 * :return: The preview.
 */
export function readyToSeal(desk) {
  const quote = quoteFor(desk, "OCEAN", desk.clock());
  const attached = desk.addOrUpdateCargo({ freightQuoteToken: quote.quoteToken });
  if (!attached.ok) {
    throw new Error(attached.reason);
  }
  for (const doc of desk.documents()) {
    desk.attestDocument(doc.id, true);
  }
  return desk.previewClearanceFiling();
}

/**
 * Every string and number inside a value, for leak scans.
 */
export function flatten(value, out = []) {
  if (value === null || value === undefined) {
    return out;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) {
      flatten(item, out);
    }
  } else {
    out.push(String(value));
  }
  return out;
}
