// The visitor's consent before the Cross-Origin Wire: what the card lists, that declining
// makes no ActionBridgeClient call and sends nothing, and that approving runs the two
// allowlisted calls over the runtime's real bridge client. The last tests click the wire
// panel's own buttons, so the page cannot reach the partner around ConsentGate.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { App, ClearanceDesk } from "../site/app.js";
import { BeaconVerify } from "../site/beacon.js";
import { HarborQuoteClient } from "../site/harborquote-client.js";
import { ActionBridgeClient } from "../site/runtime/action-transport.js";
import { WirePanel } from "../site/wire-panel.js";
import { ConsentGate, WireAudit } from "../site/wire.js";
import { PEER_BASE, ROOT, SITE_BASE, fixedClock, standInBridge } from "./helpers.mjs";

const LIVE_PEER = "https://harborquote-peer.pages.dev";
const PRIVATE = { taxId: "VN-TAX-0399517", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };
const SHIPMENT = ["originPort", "destinationPort", "mode", "cargoClass", "grossKg", "volumeM3"];

function privateDesk() {
  const desk = new ClearanceDesk({ clock: fixedClock });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  return desk;
}

/**
 * Watch every way out: the bridge client, the network and, through standInBridge, frames.
 */
function watch(t) {
  return {
    connect: t.mock.method(ActionBridgeClient.prototype, "connect"),
    request: t.mock.method(ActionBridgeClient.prototype, "request"),
    dispose: t.mock.method(ActionBridgeClient.prototype, "dispose"),
    fetch: t.mock.method(globalThis, "fetch", async () => {
      throw new Error("Nothing may be fetched here.");
    }),
  };
}

const counts = spies => Object.fromEntries(Object.entries(spies).map(([name, spy]) => [name, spy.mock.callCount()]));

test("the card names the exact origin, every field that would cross and the four private fields, masked", () => {
  const desk = privateDesk();
  const card = ConsentGate.card(desk, { peerBase: LIVE_PEER, mode: "OCEAN" });
  assert.equal(card.ok, true);
  assert.equal(card.peerOrigin, LIVE_PEER);
  assert.deepEqual(card.fields.filter(field => field.shipment).map(field => field.name), SHIPMENT);
  assert.deepEqual(card.fields.filter(field => !field.shipment).map(field => [field.name, field.only]), [["equipment", null], ["hsCodes", ["quote_voyage"]]]);
  // Nothing crosses that the card does not list.
  for (const call of card.calls) {
    for (const [name, value] of Object.entries(call.args)) {
      assert.deepEqual(card.fields.find(field => field.name === name)?.value, value, `${call.name}.${name}`);
    }
  }
  assert.deepEqual(card.kept.map(secret => secret.key).sort(), ["commitmentNonce", "exporterTaxId", "marginFloorUsd", "unitCostCents"]);
  for (const value of [PRIVATE.taxId, "73.17", "158.41", "17.5"]) {
    assert.ok(!JSON.stringify(card).includes(value), `the card holds ${value}`);
  }
  assert.deepEqual(ConsentGate.card(desk, { peerBase: LIVE_PEER, mode: "AIR" }).fields.filter(field => !field.shipment).map(field => field.name), ["hsCodes"], "air freight has no container");
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 0 }, { sku: "TUNA-LOIN-YF", quantity: 0 }] });
  assert.equal(ConsentGate.card(desk, { peerBase: LIVE_PEER }).ok, false, "no cargo, so there is nothing to ask about");
});

test("declining makes zero ActionBridgeClient calls, looks nothing up and sends 0 bytes", async t => {
  const bridge = await standInBridge(t);
  const spies = watch(t);
  const resolveBridge = t.mock.fn(async () => bridge.url);
  const createClient = t.mock.fn();
  const card = ConsentGate.card(privateDesk(), { peerBase: PEER_BASE });
  // Only the exact answer "approve" sends anything.
  for (const answer of ["decline", "", "allow", "Approve", true, undefined]) {
    assert.deepEqual(await ConsentGate.answer(card, answer, { resolveBridge, createClient }), { approved: false, peerOrigin: PEER_BASE, messages: 0, bytes: 0 });
  }
  assert.deepEqual(counts({ ...spies, resolveBridge, createClient }), { connect: 0, request: 0, dispose: 0, fetch: 0, resolveBridge: 0, createClient: 0 });
  assert.deepEqual([bridge.received, bridge.listeners.size], [[], 0]);
});

test("approving runs both calls over the real bridge client, with the card's arguments only", async t => {
  const desk = privateDesk();
  const bridge = await standInBridge(t);
  const connect = t.mock.method(ActionBridgeClient.prototype, "connect");
  const resolveBridge = t.mock.fn(async base => `${base}/bridge/action-bridge.html`);
  const card = ConsentGate.card(desk, { peerBase: PEER_BASE });
  const outcome = await ConsentGate.answer(card, "approve", { resolveBridge });
  assert.equal(outcome.approved, true);
  assert.equal(outcome.report.ok, true, outcome.report.error);
  assert.deepEqual(resolveBridge.mock.calls.map(call => call.arguments), [[PEER_BASE]]);
  assert.equal(connect.mock.callCount(), 1);
  assert.deepEqual(bridge.received.map(message => message.name ?? message.type), ["catalog", "quote_voyage", "compare_incoterms"]);
  assert.deepEqual(bridge.received.slice(1).map(message => message.args), card.calls.map(call => call.args));
  assert.ok(bridge.received.slice(1).every(message => Object.keys(message.slyData).length === 0));
  assert.deepEqual(WireAudit.scan(bridge.received, WireAudit.ledger(desk)).leaks, []);
});

test("an approval does not carry to another origin", async t => {
  const connect = t.mock.method(ActionBridgeClient.prototype, "connect");
  const card = ConsentGate.card(privateDesk(), { peerBase: PEER_BASE });
  const resolveBridge = async () => "https://elsewhere.example/bridge/action-bridge.html";
  await assert.rejects(ConsentGate.answer(card, "approve", { resolveBridge }), /not the http:\/\/localhost:8081 you approved, so nothing was sent/);
  assert.equal(connect.mock.callCount(), 0);
});

/**
 * Just enough DOM for the wire panel: its page elements and whatever h() builds in them,
 * beside standInBridge's frame. Mounts the panel as the browser does.
 *
 * :return: A promise of {$, click, frames: () => the frames created, bridge, spies,
 *   fetched: the URLs requested}.
 */
async function mountPanel(t) {
  const bridge = await standInBridge(t);
  class Element {
    constructor(tag) {
      Object.assign(this, { tag, children: [], attributes: new Map(), listeners: new Map(), className: "", value: "", hidden: false, disabled: false });
    }
    get id() {
      return this.attributes.get("id") || "";
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    replaceWith() {}
    scrollIntoView() {}
    focus() {}
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    get textContent() {
      return this.children.map(child => (typeof child === "string" ? child : child.textContent)).join("");
    }
    set textContent(text) {
      this.children = [String(text)];
    }
    find(id) {
      if (this.id === id) {
        return this;
      }
      for (const child of this.children) {
        const found = typeof child === "string" ? null : child.find(id);
        if (found) {
          return found;
        }
      }
      return null;
    }
  }
  const ids = [
    "wire", "wire-run", "wire-guard", "wire-beacon", "wire-inject", "wire-toggle", "wire-body", "wire-status", "wire-peer", "peer-base", "freight-mode", "freight-error",
    "wire-corridor-svg", "wire-corridor-origin", "wire-corridor-peer", "wire-corridor-receipt", "wire-corridor-result", "wire-corridor-desc", "fw-test-leak", "fw-test-injection", "fw-leak-count",
  ];
  const page = new Map(ids.map(id => {
    const element = new Element("div");
    element.setAttribute("id", id);
    return [id, element];
  }));
  const $ = id => page.get(id) || page.get("wire-body").find(id);
  const frame = globalThis.document.createElement;
  let frames = 0;
  Object.assign(globalThis.document, {
    createElement: tag => (tag === "iframe" ? (frames += 1, frame(tag)) : new Element(tag)),
    createElementNS: (namespace, tag) => new Element(tag),
    getElementById: $,
    activeElement: null,
  });
  globalThis.window.matchMedia = query => ({ matches: query.includes("prefers-reduced-motion"), addEventListener() {} });
  const before = { Node: globalThis.Node, location: globalThis.location };
  Object.assign(globalThis, { Node: Element, location: new URL(SITE_BASE) });
  t.after(() => Object.assign(globalThis, before));

  const manifest = await readFile(path.join(ROOT, "peer", "agent-manifest.json"), "utf8");
  const spies = watch(t);
  const fetched = [];
  spies.fetch.mock.mockImplementation(async url => {
    fetched.push(String(url));
    return new Response(manifest);
  });
  t.mock.method(HarborQuoteClient, "base", async () => PEER_BASE);
  t.mock.method(HarborQuoteClient, "discover", async () => `${PEER_BASE}/harborquote`);
  Object.assign(WirePanel, { latest: "handshake", corridorPrompt: null, consent: null, declined: null, result: null, guard: null, beacon: null, beaconDeclined: null, injection: null });
  await WirePanel.mount();
  const click = id => $(id).listeners.get("click")();
  return { $, click, frames: () => frames, bridge, spies, fetched };
}

function corridor({ $ }) {
  const { attributes } = $("wire-corridor-svg");
  return [attributes.get("data-operation"), attributes.get("data-state"), $("wire-corridor-result").textContent];
}

test("the panel's Decline sends nothing and shows the proof; Approve then runs the live calls", async t => {
  const panel = await mountPanel(t);
  assert.deepEqual(corridor(panel), ["handshake", "idle", ""]);
  assert.equal(panel.$("wire-corridor-origin").textContent, new URL(SITE_BASE).host);
  assert.equal(panel.$("wire-corridor-peer").textContent, panel.$("wire-peer").textContent);
  await panel.click("wire-run");
  assert.deepEqual(corridor(panel), ["handshake", "consent", "Awaiting consent"]);
  assert.equal(panel.$("wire-consent-origin").textContent, PEER_BASE);
  const card = panel.$("wire-consent-card").textContent;
  for (const name of [...SHIPMENT, "equipment", "hsCodes", "exporterTaxId", "marginFloorUsd", "commitmentNonce", "unitCostCents", "Approve & Call HarborQuote", "Decline — Send 0 Bytes"]) {
    assert.ok(card.includes(name), `the card lists ${name}`);
  }
  assert.deepEqual(panel.fetched, [], "asking contacts nobody");

  await panel.click("wire-decline");
  assert.deepEqual(corridor(panel), ["handshake", "declined", "Declined · 0 sent"]);
  assert.deepEqual(counts(panel.spies), { connect: 0, request: 0, dispose: 0, fetch: 0 });
  assert.deepEqual([panel.frames(), panel.bridge.received, panel.bridge.listeners.size], [0, [], 0]);
  assert.ok(panel.$("wire-body").textContent.includes(`CONSENT DECLINED · 0 bytes sent to ${PEER_BASE} · bridge not contacted`));
  assert.equal(panel.$("wire-consent-card"), null);
  assert.equal(WirePanel.result, null);
  assert.equal(WirePanel.evidence().handshake, null, "the audit export claims no handshake");

  await panel.click("wire-run");
  assert.ok(!panel.$("wire-body").textContent.includes("CONSENT DECLINED"), "a new card replaces the notice");
  await panel.click("wire-approve");
  assert.deepEqual(corridor(panel), ["handshake", "verified", "Handshake verified"]);
  panel.click("wire-toggle");
  assert.equal(panel.$("wire-body").hidden, true);
  assert.deepEqual(corridor(panel), ["handshake", "verified", "Handshake verified"]);
  assert.deepEqual(panel.fetched, [`${PEER_BASE}/agent-manifest.json`]);
  assert.equal(panel.spies.connect.mock.callCount(), 1);
  assert.equal(panel.frames(), 1);
  assert.deepEqual(panel.bridge.received.map(message => message.name ?? message.type), ["catalog", "quote_voyage", "compare_incoterms"]);
  assert.match(panel.$("wire-status").textContent, /^200 OK · Verified Origin · approved by you · 2 calls to HarborQuote/);
  assert.ok(panel.$("wire-attach"), "the quote can be attached");
  assert.equal(WirePanel.evidence().handshake.messages, 3);

  // Declining a later run posts nothing more and keeps the earlier one on screen, labelled.
  await panel.click("wire-run");
  await panel.click("wire-decline");
  assert.match(panel.$("wire-body").textContent, /^CONSENT DECLINED .*Below: what an earlier run on this page sent, before you declined\./);
  assert.deepEqual([panel.spies.connect.mock.callCount(), panel.frames(), panel.bridge.received.length], [1, 1, 3]);
  App.page.notify();
  assert.match(panel.$("wire-status").textContent, /^Handshake declined/, "a change on the page keeps the declined status");
});

test("an open card follows the filing, and a stale approval sends nothing", async t => {
  const panel = await mountPanel(t);
  await panel.click("wire-run");
  const { version, calls: [voyage] } = WirePanel.consent;

  assert.equal(App.page.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 310 }] }).ok, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(WirePanel.consent.version, App.page.version);
  assert.notEqual(WirePanel.consent.calls[0].args.grossKg, voyage.args.grossKg);
  assert.ok(panel.$("wire-consent-card").textContent.includes(String(WirePanel.consent.calls[0].args.grossKg)));

  // A card from before the change, as if it were answered before it could be redrawn.
  WirePanel.consent = { ...WirePanel.consent, version };
  await panel.click("wire-approve");
  assert.deepEqual(counts(panel.spies), { connect: 0, request: 0, dispose: 0, fetch: 0 });
  assert.equal(WirePanel.consent.version, App.page.version, "the card is redrawn and asks again");
  assert.match(panel.$("wire-status").textContent, /nothing was sent/);
});

test("Test Leak Guard sends 0 bytes when unapproved or declined and keeps consent state intact", async t => {
  const panel = await mountPanel(t);
  await panel.click("wire-run");
  await panel.click("wire-decline");
  await panel.click("wire-guard");
  assert.deepEqual(counts(panel.spies), { connect: 0, request: 0, dispose: 0, fetch: 0 });
  assert.deepEqual([panel.frames(), panel.bridge.received], [0, []]);
  assert.ok(WirePanel.declined, "declined state is preserved");
  assert.ok(WirePanel.guard?.probe?.safe, "local guard strip still verified");
  assert.equal(WirePanel.guard?.probe?.posted, false, "nothing was posted over the bridge");
});

test("the BeaconGrid consent button shows the approved targets and the Decline button sends nothing", async t => {
  const panel = await mountPanel(t);
  await panel.click("wire-beacon");
  const card = panel.$("wire-consent-card").textContent;
  for (const entry of ["https://keyrook-labs.github.io/beacongrid/", "https://harborquote-peer.pages.dev", "search_agent_directory", "get_registry_state", "Approve & Verify 3 Sites", "Decline — Send 0 Bytes"]) {
    assert.ok(card.includes(entry), entry);
  }
  assert.deepEqual(panel.fetched, []);
  await panel.click("wire-decline");
  assert.deepEqual(counts(panel.spies), { connect: 0, request: 0, dispose: 0, fetch: 0 });
  assert.deepEqual([panel.frames(), panel.bridge.received], [0, []]);
  assert.match(panel.$("wire-body").textContent, /CONSENT DECLINED · 0 bytes sent to https:\/\/keyrook-labs.github.io\/beacongrid\//);
  assert.equal(WirePanel.evidence().beacon, null);
});

test("the SVG follows a BeaconGrid check from preparation through proof and an incomplete retry", async t => {
  const panel = await mountPanel(t);
  const run = panel.click("wire-beacon");
  assert.deepEqual(corridor(panel), ["beacon", "preparing", "Preparing consent…"]);
  await run;
  assert.deepEqual(corridor(panel), ["beacon", "consent", "Awaiting consent"]);
  assert.match(panel.$("wire-corridor-desc").textContent, /published HarborQuote at harborquote-peer\.pages\.dev/);

  const report = { frames: [], shared: [], exchanges: [], verified: true };
  t.mock.method(BeaconVerify, "answer", async () => {
    assert.deepEqual(corridor(panel), ["beacon", "working", "Checking both sites…"]);
    assert.equal(panel.$("fw-test-leak").disabled, true);
    assert.equal(panel.$("fw-test-injection").disabled, true);
    return { harbor: report, beacon: report, publisher: { state: "verified" } };
  });
  const assess = t.mock.method(BeaconVerify, "assess", () => ({ verified: true, checks: [] }));
  await panel.click("wire-approve");
  assert.deepEqual(corridor(panel), ["beacon", "verified", "Published peer verified"]);
  assert.equal(panel.$("fw-test-leak").disabled, false);
  assert.equal(panel.$("fw-test-injection").disabled, false);
  assess.mock.mockImplementation(() => ({ verified: false, checks: [] }));
  await panel.click("wire-beacon");
  assert.deepEqual(corridor(panel), ["beacon", "consent", "Awaiting consent"]);
  await panel.click("wire-approve");
  assert.deepEqual(corridor(panel), ["beacon", "failed", "3-site check incomplete"]);
});

test("the privacy membrane triggers both guard drills and replaces the active SVG proof", async t => {
  const markup = await readFile(path.join(ROOT, "site", "index.html"), "utf8");
  assert.match(markup, /<svg id="wire-corridor-svg"[\s\S]*?<\/svg>\s*<\/div>\s*<p class="wire-status"[^>]*><\/p>\s*<div id="wire-body" hidden>/);
  assert.match(markup, /OUTBOUND · <strong id="fw-public-count">6 PUBLIC<\/strong>/);
  assert.match(markup, /SLY_DATA VAULT · <strong id="fw-leak-count">0 LEAKED<\/strong>/);
  assert.match(markup, /id="fw-test-leak"[^>]*>Test Leak<\/button>/);
  assert.match(markup, /id="fw-test-injection"[^>]*>Test Injection<\/button>/);

  const panel = await mountPanel(t);
  await panel.click("wire-run");
  const consent = WirePanel.consent;
  const leak = panel.click("fw-test-leak");
  assert.deepEqual(corridor(panel), ["guard", "working", "Testing firewall…"]);
  await leak;
  assert.deepEqual(corridor(panel), ["guard", "blocked", "4 private blocked"]);
  assert.equal(WirePanel.guard.probe.posted, false);
  await panel.click("fw-test-injection");
  assert.deepEqual(corridor(panel), ["inject", "blocked", "0 fields mutated"]);
  assert.equal(panel.$("fw-leak-count").textContent, "0 LEAKED");
  assert.equal(panel.$("wire-body").hidden, false);
  assert.equal(WirePanel.consent, consent);
  assert.deepEqual(counts(panel.spies), { connect: 0, request: 0, dispose: 0, fetch: 0 });
});
