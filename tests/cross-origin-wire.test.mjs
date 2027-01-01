// The Cross-Origin Wire: the two calls, the capture of what crosses the MessagePort and the
// sly_data leak detector. The handshake runs the runtime's own ActionBridgeClient over a
// real MessageChannel; only the browser's iframe is a stand-in (standInBridge), answering
// with HarborQuote's real bridge actions.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { WirePanel } from "../site/wire-panel.js";
import { CrossOriginWire, WireAudit } from "../site/wire.js";
import { PEER_BASE, fixedClock, readyToSeal, standInBridge } from "./helpers.mjs";

const PRIVATE = { taxId: "VN-TAX-0399517", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };

/**
 * A sealed filing with distinctive private values, so the commitment nonce exists too.
 */
async function sealedDesk() {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan", acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, true, receipt.reason);
  return desk;
}

/**
 * Run the wire against a stand-in bridge frame.
 *
 * :param t: The test context, which restores the globals.
 * :param options: {calls} and the options of standInBridge().
 * :return: A promise of {report, received: the messages the bridge side got}.
 */
async function handshake(t, { calls, ...options }) {
  const bridge = await standInBridge(t, options);
  const report = await CrossOriginWire.run({ bridgeUrl: bridge.url, calls });
  assert.equal(bridge.listeners.size, 0, "every message listener is removed");
  return { report, received: bridge.received };
}

const sentBy = report => report.frames.filter(frame => frame.direction === "sent").map(frame => frame.data);

test("the two calls carry the corridor, container, weight and HS codes, and nothing private", async () => {
  const desk = await sealedDesk();
  const { ok, calls } = CrossOriginWire.calls(desk, "OCEAN");
  assert.equal(ok, true);
  assert.deepEqual(calls.map(call => call.name), ["quote_voyage", "compare_incoterms"]);
  const shipment = { originPort: "VNCLI", destinationPort: "NLRTM", mode: "OCEAN", cargoClass: "frozen", grossKg: 19890, volumeM3: 51.9, equipment: "40RF" };
  assert.deepEqual(calls[0].args, { ...shipment, hsCodes: ["0306.17", "0304.87"] });
  assert.deepEqual(calls[1].args, shipment, "compare_incoterms gets no HS codes: it does not need them");
  const air = CrossOriginWire.calls(desk, "AIR");
  assert.equal(air.calls[0].args.equipment, undefined, "air freight has no container");
  assert.equal(air.calls[0].args.destinationPort, "AMS");
  desk.startNewFiling();
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 0 }, { sku: "TUNA-LOIN-YF", quantity: 0 }] });
  assert.equal(CrossOriginWire.calls(desk).ok, false, "no cargo, so nothing is sent");
});

test("the handshake verifies the origin, times both calls and captures exactly what the bridge received", async t => {
  const desk = await sealedDesk();
  const { calls } = CrossOriginWire.calls(desk);
  const { report, received } = await handshake(t, { calls });
  assert.equal(report.error, undefined);
  assert.equal(report.ok, true);
  assert.deepEqual([report.verified, report.readyOrigin, report.peerOrigin], [true, PEER_BASE, PEER_BASE]);
  assert.ok(report.handshakeMs >= 0);
  assert.ok(report.shared.includes("quote_voyage") && report.shared.includes("compare_incoterms"));
  assert.deepEqual(sentBy(report), received, "the capture is the messages that arrived, byte for byte");
  assert.deepEqual(sentBy(report).map(message => [message.type, message.name]), [["catalog", undefined], ["execute", "quote_voyage"], ["execute", "compare_incoterms"]]);
  const [voyage, incoterms] = report.exchanges;
  for (const exchange of report.exchanges) {
    assert.equal(exchange.status, "ok", exchange.reason);
    assert.ok(Number.isFinite(exchange.latencyMs) && exchange.latencyMs >= 0);
    assert.equal(exchange.sent.name, exchange.name);
    assert.deepEqual(exchange.sent.slyData, {}, "the protocol's private slot stays empty");
    assert.equal(exchange.received.id, exchange.sent.id);
  }
  assert.match(voyage.received.value.quoteToken, /^HQ1\.VNCLI\.NLRTM\.FCL\.40RF\.1\.frozen\.19890\./);
  assert.deepEqual(voyage.received.value.manifestHsCodes, ["0306.17", "0304.87"]);
  assert.deepEqual(incoterms.received.value.incoterms.map(row => row.incoterm), ["FOB", "CIF", "DDP"]);
  // The panel prints each message as JSON that reads back to the same object.
  assert.deepEqual(JSON.parse(WirePanel.json(voyage.received)), voyage.received);
  assert.match(WirePanel.json(voyage.sent), /"hsCodes": \["0306\.17", "0304\.87"\]/);
});

test("sly_data audit: zero private keys or values anywhere in the outbound wire payload", async t => {
  const desk = await sealedDesk();
  const { calls } = CrossOriginWire.calls(desk);
  const { report } = await handshake(t, { calls });
  const sent = sentBy(report);
  const ledger = WireAudit.ledger(desk);
  const audit = WireAudit.scan(sent, ledger);
  assert.equal(audit.messages, 3);
  assert.equal(audit.bytes, sent.reduce((sum, message) => sum + Buffer.byteLength(JSON.stringify(message)), 0));
  assert.deepEqual(audit.leaks, []);
  // The same, searched as plain text without the detector.
  const text = JSON.stringify(sent);
  assert.equal(desk.sealed.commitmentNonce.length, 32);
  for (const value of ["marginFloorUsd", "exporterTaxId", "commitmentNonce", "taxId", "minMargin", "unitCost", "sly_data", PRIVATE.taxId, "0399517", desk.sealed.commitmentNonce, "73.17", "7317", "158.41", "15841", "17.5"]) {
    assert.ok(!text.includes(value), `${value} crossed the wire`);
  }
  assert.deepEqual(ledger.map(row => row.key), ["marginFloorUsd", "exporterTaxId", "commitmentNonce", "unitCostCents"]);
  const shown = JSON.stringify(ledger.map(row => row.masked));
  for (const value of [PRIVATE.taxId, desk.sealed.commitmentNonce, "73.17", "158.41"]) {
    assert.ok(!shown.includes(value), `the panel would print ${value}`);
  }
});

test("sly_data audit: the detector catches every kind of leak", async () => {
  const desk = await sealedDesk();
  const ledger = WireAudit.ledger(desk);
  const [floor] = ledger;
  const [floorCents, floorUsd] = floor.numbers;
  const clean = { id: 2, type: "execute", name: "quote_voyage", args: CrossOriginWire.calls(desk).calls[0].args, requestId: "wire:quote_voyage", slyData: {} };
  assert.deepEqual(WireAudit.scan([clean], ledger).leaks, []);
  const leaks = [
    ["marginFloorUsd", { ...clean, args: { ...clean.args, marginFloorUsd: 1 } }],
    ["marginFloorUsd", { ...clean, args: { ...clean.args, budget: floorUsd } }],
    ["marginFloorUsd", { ...clean, args: { ...clean.args, budgetCents: floorCents } }],
    ["marginFloorUsd", { ...clean, args: { ...clean.args, note: `Floor ${floor.strings[1]}` } }],
    ["exporterTaxId", { ...clean, args: { ...clean.args, exporterTaxId: "x" } }],
    ["exporterTaxId", { ...clean, args: { ...clean.args, hsCodes: [PRIVATE.taxId] } }],
    ["commitmentNonce", { ...clean, requestId: `wire:${desk.sealed.commitmentNonce}` }],
    ["unitCostCents", { ...clean, args: { ...clean.args, note: "cost 73.17 a carton" } }],
    ["unitCostCents", { ...clean, args: { ...clean.args, cost: 15841 } }],
    ["slyData", { ...clean, slyData: { private_margin_check: "warn" } }],
    ["sly_data", { ...clean, sly_data: {} }],
    ["private JWK", { ...clean, key: { kty: "EC", d: "x" } }],
  ];
  for (const [what, message] of leaks) {
    const found = WireAudit.scan([message], ledger).leaks;
    assert.ok(found.some(leak => leak.what === what), `${what} was missed in ${JSON.stringify(message)}: ${JSON.stringify(found)}`);
  }
});

test("sly_data audit: a weight or HS code that equals a private amount is not a leak", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  // $198.90 is 19,890 cents, the filing's gross weight; $4.87 sits inside HS 0304.87.
  desk.updateVault({ unitCosts: { "SHRIMP-1620": 198.9, "TUNA-LOIN-YF": 4.87 } });
  const { calls } = CrossOriginWire.calls(desk);
  const messages = calls.map((call, index) => ({ id: index + 1, type: "execute", ...call, slyData: {} }));
  assert.deepEqual(WireAudit.scan(messages, WireAudit.ledger(desk)).leaks, []);
});

test("the crossed column is read back from the sent messages, leaving no argument out", async () => {
  const desk = await sealedDesk();
  const messages = [{ id: 1, type: "catalog" }, ...CrossOriginWire.calls(desk).calls.map(call => ({ type: "execute", ...call }))];
  assert.deepEqual(WireAudit.crossed(messages).map(row => [row.label, row.value]), [
    ["HS code", "0306.17 · 0304.87"],
    ["Container size", "40RF"],
    ["Route corridor", "VNCLI → NLRTM"],
    ["Gross weight", "19,890 kg"],
    ["Mode", "OCEAN"],
    ["Cargo class", "frozen"],
    ["Volume, m³", "51.9"],
  ]);
  assert.ok(WireAudit.crossed([{ type: "catalog" }]).every(row => row.value === null));
});

test("an action the bridge does not share is reported and never sent", async t => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const { report, received } = await handshake(t, { calls: CrossOriginWire.calls(desk).calls, hidden: ["quote_voyage"] });
  assert.equal(report.ok, false);
  assert.deepEqual(report.exchanges.map(exchange => exchange.status), ["not-shared", "ok"]);
  assert.equal(report.exchanges[0].sent, null);
  assert.ok(!received.some(message => message.name === "quote_voyage"));
});

test("a frame that announces from another origin is never connected and gets nothing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const desk = new ClearanceDesk({ clock: fixedClock });
  // The runtime gives up after 10 s; the mocked clock skips the wait.
  const { report, received } = await handshake(t, { calls: CrossOriginWire.calls(desk).calls, announceFrom: "https://example.org", clock: () => t.mock.timers.tick(10000), peerNow: null });
  assert.equal(report.ok, false);
  assert.equal(report.verified, false);
  assert.equal(report.readyOrigin, "https://example.org");
  assert.match(report.error, /Action bridge unavailable/);
  assert.deepEqual([report.frames, received], [[], []]);
});
