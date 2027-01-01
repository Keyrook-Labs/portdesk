// Quote provenance. The HQ1 digest is an unkeyed checksum that anyone can recompute, so
// PortDesk also records which quote tokens HarborQuote's action bridge returned in this
// page session, and says which kind a filing holds. The bridge runs the runtime's own
// ActionBridgeClient over a real MessageChannel; only the iframe is a stand-in.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { App, ClearanceDesk } from "../site/app.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { Digest } from "../site/digest.js";
import { HarborQuoteClient } from "../site/harborquote-client.js";
import { ClearanceJourney } from "../site/journey.js";
import { SlyGuard } from "../site/sly-guard.js";
import { WirePanel } from "../site/wire-panel.js";
import { CrossOriginWire } from "../site/wire.js";
import { PEER_BASE, ROOT, fixedClock, quoteFor, standInBridge } from "./helpers.mjs";

const EXTERNAL = { status: "format-digest-checked", label: "Format & Digest Checked (external/manual token — not fetched via live bridge in this session)" };
const BRIDGED = `Bridge-Verified (${PEER_BASE})`;

/**
 * A desk that keeps the client's bridge receipts for the length of a test.
 *
 * :param t: The test context.
 * :param partner: The published partner network URL.
 */
function trackedDesk(t, partner = `${PEER_BASE}/harborquote`) {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  HarborQuoteClient.desk = desk;
  HarborQuoteClient.networkUrl = partner;
  SlyGuard.protect(desk);
  t.after(() => {
    HarborQuoteClient.desk = App.page;
    HarborQuoteClient.networkUrl = null;
    SlyGuard.protect(App.page);
  });
  return desk;
}

async function handshake(t, desk) {
  const bridge = await standInBridge(t);
  const report = await CrossOriginWire.run({ bridgeUrl: bridge.url, calls: CrossOriginWire.calls(desk, "OCEAN").calls });
  assert.equal(report.ok, true, report.error);
  return { report, token: report.exchanges[0].received.value.quoteToken };
}

async function seal(desk) {
  for (const doc of desk.documents()) {
    desk.attestDocument(doc.id, true);
  }
  const preview = desk.previewClearanceFiling();
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
  assert.equal(receipt.ok, true, receipt.reason);
  return preview;
}

const provenance = desk => desk.getExportState().freightQuote.provenance;
const freightStep = desk => ClearanceJourney.steps(desk.getExportState()).steps[1].status;

test("a token supplied without a bridge receipt is Format & Digest Checked, and sealed as such", async t => {
  const desk = trackedDesk(t);
  const attached = desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken });
  assert.equal(attached.ok, true, attached.reason);
  assert.ok(attached.changes.some(change => change.endsWith(EXTERNAL.label)), attached.changes.join());
  assert.deepEqual(provenance(desk), EXTERNAL);
  assert.equal(freightStep(desk), "Digest Checked");
  const preview = await seal(desk);
  assert.equal(preview.freightProvenance, EXTERNAL.label);
  assert.deepEqual(desk.sealed.manifest.freightQuoteProvenance, EXTERNAL);
  assert.equal((await desk.verifySeal()).valid, true);
});

test("a price forged and re-digested passes the unkeyed checksum but is never Bridge-Verified", async t => {
  const desk = trackedDesk(t);
  const { token } = await handshake(t, desk);
  const fields = token.split(".").slice(0, -1);
  fields[11] = "100"; // Main freight: $1.00.
  const forged = `${fields.join(".")}.${Digest.quoteDigest(fields.join("."))}`;
  assert.equal(CustomsEngine.parseQuoteToken(forged).ok, true, "anyone can recompute the HQ1 digest");
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: forged }).ok, true);
  assert.deepEqual(provenance(desk), EXTERNAL);
});

test("a token HarborQuote's bridge returned this session is Bridge-Verified with its origin", async t => {
  const desk = trackedDesk(t);
  const { token } = await handshake(t, desk);
  const receivedAt = fixedClock().toISOString();
  assert.deepEqual(desk.quoteReceipts.get(token), { origin: PEER_BASE, action: "quote_voyage", receivedAt });
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: token }).ok, true);
  const expected = { status: "bridge-verified", label: BRIDGED, origin: PEER_BASE, receivedAt, action: "quote_voyage" };
  assert.deepEqual(provenance(desk), expected);
  assert.equal(freightStep(desk), "Bridge-Verified");
  await seal(desk);
  assert.deepEqual(desk.sealed.manifest.freightQuoteProvenance, expected);
  assert.equal((await desk.verifySeal()).valid, true);
  // A receipt lasts for the page session, not for one filing.
  desk.startNewFiling();
  desk.addOrUpdateCargo({ freightQuoteToken: token });
  assert.equal(provenance(desk).label, BRIDGED);
});

test("changing the partner address while the quote card is open requires fresh consent", async t => {
  const controls = { "freight-mode": { value: "OCEAN" }, "freight-request": {}, "freight-error": {} };
  const before = globalThis.document;
  globalThis.document = { getElementById: id => controls[id] };
  t.after(() => { globalThis.document = before; });
  let base = PEER_BASE;
  t.mock.method(HarborQuoteClient, "base", async () => base);
  t.mock.method(HarborQuoteClient, "askConsent", async info => {
    assert.equal(info.host, new URL(PEER_BASE).host);
    base = "https://other.example";
    return "allow";
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  await HarborQuoteClient.onRequest({ preventDefault() {} });
  assert.equal(fetch.mock.callCount(), 0);
  assert.match(controls["freight-error"].textContent, /address changed/i);
  assert.equal(controls["freight-request"].disabled, false);
});

test("the Request quote call records its receipt through the runtime's registerRemoteActions", async t => {
  const desk = trackedDesk(t);
  await standInBridge(t);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(String(url), `${PEER_BASE}/agent-manifest.json`);
    return new Response(await readFile(path.join(ROOT, "peer", "agent-manifest.json")));
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const receipt = await HarborQuoteClient.fetchQuote(desk.freightRequest("OCEAN").args, PEER_BASE);
  assert.equal(receipt.status, "succeeded", receipt.error);
  assert.equal(desk.quoteReceipts.get(receipt.result.quoteToken)?.action, "quote_freight_shipment");
});

test("a bridge on any origin but HarborQuote's records nothing", async t => {
  const desk = trackedDesk(t, "https://harborquote-peer.pages.dev/harborquote");
  const { token } = await handshake(t, desk);
  assert.equal(desk.quoteReceipts.size, 0);
  assert.equal(desk.quoteProvenance(token).status, "format-digest-checked");
});

test("a later receipt upgrades the draft without a new version, and never relabels a seal", async t => {
  const desk = trackedDesk(t);
  const token = quoteFor(desk).quoteToken;
  desk.addOrUpdateCargo({ freightQuoteToken: token });
  const version = desk.version;
  let redraws = 0;
  desk.subscribe(() => redraws++);
  desk.recordBridgeQuote({ token, origin: PEER_BASE, action: "quote_voyage" });
  assert.deepEqual([desk.version, redraws, provenance(desk).label], [version, 1, BRIDGED]);

  const other = trackedDesk(t);
  other.addOrUpdateCargo({ freightQuoteToken: token });
  await seal(other);
  other.recordBridgeQuote({ token, origin: PEER_BASE, action: "quote_voyage" });
  assert.deepEqual(provenance(other), EXTERNAL);
  assert.equal((await other.verifySeal()).valid, true);
});

test("the handshake offers its quote for a one-click attach, and says when it cannot", async t => {
  const desk = trackedDesk(t);
  const { report, token } = await handshake(t, desk);
  const result = { report };
  const offer = () => WirePanel.offer(result, desk);
  const total = CustomsEngine.usd(report.exchanges[0].received.value.totalCents);
  assert.deepEqual([offer().state, offer().token, offer().total], ["ready", token, total]);
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: offer().token, quoteSource: "wire" }).ok, true);
  assert.deepEqual([offer().state, offer().note], ["attached", BRIDGED]);
  desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 320 }] });
  assert.equal(offer().state, "stale");
  assert.match(offer().note, /Run the handshake again/);
  desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 300 }] });
  await seal(desk);
  assert.equal(offer().state, "attached", "the sealed filing holds this quote");
  desk.startNewFiling();
  assert.equal(offer().state, "ready");
  // No offer from a bridge whose origin was not verified.
  assert.equal(WirePanel.offer({ report: { ...report, verified: false } }, desk), null);
});
