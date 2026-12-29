import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { App, ClearanceDesk } from "../site/app.js";
import { BeaconVerify } from "../site/beacon.js";
import { ActionBridgeClient } from "../site/runtime/action-transport.js";
import { SlyGuard } from "../site/sly-guard.js";
import { CrossOriginWire, WireAudit } from "../site/wire.js";
import { fixedClock, SITE_BASE } from "./helpers.mjs";

const HARBOR = BeaconVerify.PUBLISHED_PEER;
const BEACON = BeaconVerify.BASE;
const PEER_ACTIONS = ["get_carrier_lanes", "quote_freight_shipment", "check_port_congestion", "quote_voyage", "compare_incoterms"];
const LISTING = { name: "HarborQuote", url: `${HARBOR}/`, listing: "featured peer", snapshotTier: "reachable", callableByPeers: true, declaredActions: PEER_ACTIONS };
const DIRECTORY = { indexed: 410, callableByPeers: 331, snapshotAt: "2026-12-29T13:27:14.373Z" };
const bridgeUrl = base => `${base.replace(/\/$/, "")}/bridge/action-bridge.html`;

function setup(pageOrigin = SITE_BASE) {
  const desk = new ClearanceDesk({ clock: fixedClock });
  assert.equal(desk.updateVault({ taxId: "SYNTHETIC-TAX-47182", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17 } }).ok, true);
  return { desk, card: BeaconVerify.card(desk, { peerBase: "http://localhost:8081", pageOrigin }) };
}

// Iframe endpoints use actual MessagePorts. The production clients create the frames,
// validate ready origins, sanitize outbound payloads, and close their connections.
function endpoints(t, { listing = LISTING, directory = DIRECTORY } = {}) {
  const definitions = new Map([
    [bridgeUrl(HARBOR), Object.fromEntries(PEER_ACTIONS.map(name => [name, {}]))],
    [bridgeUrl(BEACON), { search_agent_directory: { ok: true, results: [listing] }, get_registry_state: { ok: true, directory } }],
  ]);
  const listeners = new Set();
  const frames = [];
  const received = [];
  const win = { addEventListener: (_, cb) => listeners.add(cb), removeEventListener: (_, cb) => listeners.delete(cb) };
  const document = {
    body: { append(frame) {
      frames.push(frame);
      setImmediate(() => listeners.forEach(listener => listener({
        origin: frame.sandbox === "allow-scripts" ? "null" : new URL(frame.src).origin,
        source: frame.contentWindow,
        data: { protocol: CrossOriginWire.PROTOCOL, type: "ready" },
      })));
    } },
    createElement(tag) {
      assert.equal(tag, "iframe");
      let port;
      const frame = {
        contentWindow: { postMessage(message, target, [transferred]) {
          assert.equal(target, frame.sandbox === "allow-scripts" ? "*" : new URL(frame.src).origin);
          assert.deepEqual(message, { protocol: CrossOriginWire.PROTOCOL, type: "connect" });
          port = transferred;
          port.onmessage = ({ data }) => {
            received.push({ url: frame.src, data });
            const actions = definitions.get(frame.src);
            const value = data.type === "catalog" ? Object.keys(actions).map(name => ({ name, effect: "read" })) : actions[data.name];
            port.postMessage({ id: data.id, ok: true, value });
          };
        } },
        remove() { port?.close(); frame.removed = true; },
      };
      return frame;
    },
  };
  const original = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: win, document });
  t.after(() => Object.assign(globalThis, original));
  return { win, frames, received, listeners };
}

const actualPublisher = ({ base, origin }) => BeaconVerify.publisher({ base, origin });

test("the card lists the exact public BeaconGrid query, published peer and four masked private fields", () => {
  const { card, desk } = setup();
  assert.equal(card.peerBase, HARBOR);
  assert.equal(card.localPeer, "http://localhost:8081");
  assert.equal(card.beaconBase, BEACON);
  assert.equal(card.sharesOrigin, false);
  assert.deepEqual(card.calls, [{ name: "search_agent_directory", args: { query: "HarborQuote", limit: 5 } }, { name: "get_registry_state", args: {} }]);
  assert.deepEqual(card.kept.map(field => field.key).sort(), ["commitmentNonce", "exporterTaxId", "marginFloorUsd", "unitCostCents"]);
  for (const field of SlyGuard.ledger(desk)) {
    assert.ok(field.strings.every(value => !JSON.stringify(card).includes(value)), field.key);
  }
  assert.equal(BeaconVerify.card(desk, { peerBase: "https://peer.example/?hidden=data", pageOrigin: SITE_BASE }).ok, false);
});

test("decline sends zero bytes and performs no lookup, fetch, handshake or frame creation", async t => {
  const { card } = setup();
  const bridge = endpoints(t);
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected fetch"));
  const connect = t.mock.method(ActionBridgeClient.prototype, "connect");
  const request = t.mock.method(ActionBridgeClient.prototype, "request");
  const resolveBridge = t.mock.fn();
  const publisher = t.mock.fn();
  for (const action of ["decline", "Approve", true, undefined]) {
    assert.deepEqual(await BeaconVerify.answer(card, action, { resolveBridge, publisher }), { approved: false, messages: 0, bytes: 0 });
  }
  for (const spy of [fetch, connect, request, resolveBridge, publisher]) {
    assert.equal(spy.mock.callCount(), 0);
  }
  assert.deepEqual(bridge.frames, []);
  assert.deepEqual(bridge.received, []);
});

test("approval from a third web origin sends only allowlisted messages and verifies the real HarborQuote attestation", async t => {
  const { card, desk } = setup();
  const bridge = endpoints(t);
  SlyGuard.protect(desk);
  t.after(() => SlyGuard.protect(App.page));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin, HARBOR);
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    requests.push(url.pathname);
    return new Response(await readFile(new URL(`../peer${url.pathname}`, import.meta.url)));
  });
  const outcome = await BeaconVerify.answer(card, "approve", { resolveBridge: bridgeUrl, publisher: actualPublisher });
  assert.equal(outcome.publisher.state, "verified");
  assert.ok(requests.includes("/attestation.json") && requests.includes("/bridge/bridge-actions.js"));
  const assessment = BeaconVerify.assess({ card, ...outcome });
  assert.equal(assessment.verified, true, JSON.stringify(assessment));
  assert.equal(assessment.checks.filter(check => check.ok).length, 4);
  assert.deepEqual(bridge.received.map(({ url, data }) => [url, data.name || data.type]), [
    [bridgeUrl(HARBOR), "catalog"], [bridgeUrl(BEACON), "catalog"],
    [bridgeUrl(BEACON), "search_agent_directory"], [bridgeUrl(BEACON), "get_registry_state"],
  ]);
  const messages = bridge.received.map(({ data }) => data);
  assert.deepEqual(messages.slice(2).map(message => message.args), card.calls.map(call => call.args));
  assert.ok(messages.slice(2).every(message => !Object.keys(message.slyData).length));
  const audit = WireAudit.scan(messages, WireAudit.ledger(desk));
  assert.equal(audit.privateBytes, 0);
  assert.deepEqual(audit.leaks, []);
  assert.equal(bridge.listeners.size, 0);
  assert.ok(bridge.frames.every(frame => frame.removed));
});

test("the hosted shared-origin BeaconGrid runs with an opaque iframe origin and still sends only public arguments", async t => {
  const { card, desk } = setup(new URL(BEACON).origin);
  const bridge = endpoints(t);
  const outcome = await BeaconVerify.answer(card, "approve", { resolveBridge: bridgeUrl, publisher: async () => ({ state: "verified" }) });
  assert.equal(card.sharesOrigin, true);
  assert.equal(outcome.beacon.readyOrigin, "null");
  assert.equal(bridge.frames[1].sandbox, "allow-scripts");
  assert.equal(BeaconVerify.assess({ card, ...outcome }).verified, true);
  assert.equal(WireAudit.scan(bridge.received.map(({ data }) => data), WireAudit.ledger(desk)).privateBytes, 0);
});

test("an off-origin bridge address gets no frame and no public query", async t => {
  const { card } = setup();
  const bridge = endpoints(t);
  const publisher = t.mock.fn();
  await assert.rejects(BeaconVerify.answer(card, "approve", {
    resolveBridge: async base => base === HARBOR ? bridgeUrl(base) : "https://other.example/bridge",
    publisher,
  }), /approved, so nothing was sent/);
  assert.deepEqual(bridge.frames, []);
  assert.deepEqual(bridge.received, []);
  assert.equal(publisher.mock.callCount(), 0);
});

test("a failed attestation, wrong directory path or missing reachability evidence keeps the verdict incomplete", async t => {
  const { card } = setup();
  endpoints(t, { listing: { ...LISTING, url: `${HARBOR}/another-site/` } });
  const outcome = await BeaconVerify.answer(card, "approve", { resolveBridge: bridgeUrl, publisher: async () => ({ state: "failed" }) });
  const bad = BeaconVerify.assess({ card, ...outcome });
  assert.equal(bad.verified, false);
  assert.equal(bad.checks.find(check => check.id === "listed").ok, false);
  assert.equal(bad.checks.find(check => check.id === "attested").ok, false);

  const [search, state] = outcome.beacon.exchanges;
  search.received.value.results = [LISTING];
  state.received.value.directory.snapshotAt = null;
  const stale = BeaconVerify.assess({ card, ...outcome, publisher: { state: "verified" } });
  assert.equal(stale.verified, false);
  assert.equal(stale.checks.find(check => check.id === "reachable").ok, false);
});
