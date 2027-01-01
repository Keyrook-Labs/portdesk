// Shared helpers for the PortDesk and HarborQuote tests. They build the runtime objects
// the browser would build (the runtime's ActionRegistry, AgentNetwork and runner) and
// drive them with a scripted model, so no LLM provider is called.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { registerActions as registerPeerBridge } from "../peer/bridge/bridge-actions.js";
import { ActionRegistry, validateData } from "../site/runtime/actions.js";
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

/**
 * A stand-in for HarborQuote's action bridge frame. The browser's iframe is replaced by
 * an object that answers over a real MessageChannel with HarborQuote's real bridge
 * actions, as serveActionBridge does, so the runtime's own ActionBridgeClient runs.
 *
 * :param t: The test context, which restores the globals.
 * :param options: {hidden: action names not to share, announceFrom: the origin the frame
 *   reports, clock: called once the frame exists, peerNow: the partner's Date, FIXED_NOW
 *   by default, or null}.
 * :return: A promise of {url, received: the messages the bridge side got, listeners}.
 */
export async function standInBridge(t, { hidden = [], announceFrom = PEER_BASE, clock, peerNow = FIXED_NOW } = {}) {
  // HarborQuote's frame runs in the visitor's browser, on the same device clock as PortDesk,
  // so the stand-in quotes on the tests' fixed day too: PortDesk refuses a quote dated after
  // its own today. null leaves Date alone, for a test that mocks timers itself.
  if (peerNow) {
    t.mock.timers.enable({ apis: ["Date"], now: peerNow });
  }
  const url = `${PEER_BASE}/bridge/action-bridge.html`;
  const registry = await registryWith(registerPeerBridge, { base: `${PEER_BASE}/bridge`, network: "harborquote" });
  const shared = [...registry.entries.values()].filter(entry => entry.availability === "bridge" && entry.callerOrigins.includes("*") && !hidden.includes(entry.name));
  const received = [];
  const listeners = new Set();
  let port;
  const contentWindow = {
    postMessage(message, targetOrigin, [transferred]) {
      assert.equal(targetOrigin, PEER_BASE, "the port is handed to the peer's origin only");
      port = transferred;
      port.onmessage = async ({ data }) => {
        received.push(data);
        if (data.type === "catalog") {
          // The definitions serveActionBridge sends, so registerRemoteActions can use them.
          port.postMessage({ id: data.id, ok: true, value: shared.map(({ name, description, inputSchema, effect, availability }) => ({ name, description, inputSchema, effect, availability })) });
          return;
        }
        try {
          const entry = shared.find(candidate => candidate.name === data.name);
          validateData(entry.inputSchema, data.args);
          port.postMessage({ id: data.id, ok: true, value: JSON.parse(JSON.stringify(await entry.execute(data.args))) });
        } catch (error) {
          port.postMessage({ id: data.id, ok: false, error: error.message });
        }
      };
    },
  };
  const win = { addEventListener: (type, listener) => listeners.add(listener), removeEventListener: (type, listener) => listeners.delete(listener) };
  const document = {
    createElement: () => ({
      contentWindow,
      remove: () => port?.close(),
      set src(src) {
        assert.equal(src, url);
        setImmediate(() => {
          for (const listener of [...listeners]) {
            listener({ source: contentWindow, origin: announceFrom, data: { protocol: "nsdeploy-actions-v1", type: "ready" } });
          }
          clock?.();
        });
      },
    }),
    body: { append: () => {} },
  };
  const before = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: win, document });
  t.after(() => Object.assign(globalThis, before));
  return { url, received, listeners };
}
