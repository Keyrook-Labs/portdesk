// The four one-click export lanes: each is a valid draft in its destination currency with
// its own agreement, sailing and load, and only the stress test drops below the private
// margin floor, without any private figure reaching HarborQuote or a model-visible result.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { CustomsData } from "../site/customs-data.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { FxRates } from "../site/fx-rates.js";
import { CustomsSeal } from "../site/seal.js";
import { fixedClock, flatten, quoteFor, readyToSeal } from "./helpers.mjs";

const EXPECTED = {
  "rotterdam": { destination: "EU", currency: "EUR", agreement: "EVFTA", transit: 30, boxes: 1, margin: "pass" },
  "tokyo": { destination: "JP", currency: "JPY", agreement: "CPTPP", transit: 9, boxes: 1, margin: "pass" },
  "felixstowe": { destination: "GB", currency: "GBP", agreement: "UKVFTA", transit: 33, boxes: 2, margin: "pass" },
  "tight-margin": { destination: "US", currency: "USD", agreement: null, transit: 18, boxes: 1, margin: "warn" },
};

const marginOf = desk => CustomsEngine.marginCheck(desk.filing, CustomsEngine.compute(desk.filing), desk.vault.values);
const loaded = id => {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  assert.equal(desk.loadCorridor(id).ok, true);
  return desk;
};

test("four lanes, the first being the seeded filing", () => {
  assert.deepEqual(CustomsData.CORRIDORS.map(lane => lane.id), Object.keys(EXPECTED));
  assert.deepEqual(ClearanceDesk.SEED, CustomsData.CORRIDORS[0].draft);
  assert.deepEqual(new ClearanceDesk({ clock: fixedClock }).activeCorridor(), "rotterdam");
  assert.deepEqual(CustomsData.CORRIDORS.map(lane => `${lane.name} (${lane.terms})`), [
    "Cat Lai → Rotterdam · Seafood (EVFTA · € EUR)",
    "Cat Lai → Tokyo · Tuna & Squid (CPTPP · ¥ JPY)",
    "Cat Lai → Felixstowe · Frozen Prawns (UKVFTA · £ GBP)",
    "Tight-Margin Stress Test (Triggers sly_data Guardrail)",
  ]);
});

test("each lane loads a valid cargo in its currency, with its agreement, sailing and load", () => {
  for (const [id, expected] of Object.entries(EXPECTED)) {
    const desk = loaded(id);
    const state = desk.getExportState();
    assert.equal(desk.activeCorridor(), id);
    assert.equal(state.destination, expected.destination, id);
    assert.equal(state.shipment.problem, undefined, id);
    assert.equal(state.shipment.cargoClass, "frozen", id);
    assert.equal(state.fx.currency, expected.currency, id);
    assert.equal(FxRates.describe(state.destination).currency, expected.currency);
    assert.equal(state.agreement, expected.agreement, id);
    assert.equal(CustomsEngine.containerLoad(CustomsEngine.profile(desk.filing.lines)).containers, expected.boxes, id);
    assert.equal(CustomsEngine.ftaSavings(desk.filing).applies, expected.agreement !== null, id);
    const quote = quoteFor(desk);
    assert.equal(quote.transitDays, expected.transit, id);
    assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quote.quoteToken }).ok, true, id);
    assert.equal(desk.getExportState().freightQuote.fitsFiling, true, id);
    assert.equal(desk.activeCorridor(), id, "attaching a quote keeps the lane");
  }
});

test("squid carries HS 0307.43 rates and, into Japan, a catch certificate", () => {
  for (const [destination, mfn, preferential] of [["EU", "6%", "0%"], ["GB", "6%", "0%"], ["JP", "3.5%", "0%"], ["US", "0%", null]]) {
    const squid = CustomsEngine.classify("SQUID-LOLIGO", destination, 10);
    assert.deepEqual([squid.hsCode, squid.mfnRate, squid.preferentialRate], ["0307.43", mfn, preferential], destination);
  }
  const documents = loaded("tokyo").documents().map(doc => doc.id);
  for (const id of ["catch-cert", "mhlw-notice", "health-cert", "temp-log", "origin-proof"]) {
    assert.ok(documents.includes(id), id);
  }
});

test("only the stress test is below the margin floor, before and after freight", () => {
  for (const [id, expected] of Object.entries(EXPECTED)) {
    const desk = loaded(id);
    const before = marginOf(desk);
    desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken });
    const after = marginOf(desk);
    assert.equal(after.status, expected.margin, id);
    assert.equal(before.status, expected.margin, `${id} before freight`);
    assert.ok(after.marginBp < before.marginBp, `${id}: freight lowers the margin`);
  }
});

test("a margin just below the floor cannot round into an unacknowledged seal", async () => {
  const desk = loaded("rotterdam");
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 176 }, { sku: "TUNA-LOIN-YF", quantity: 152 }] });
  const preview = readyToSeal(desk);
  assert.equal(preview.ready, true);
  // With the standard quote this order is 20 cents short of the floor.
  const computed = CustomsEngine.compute(desk.filing);
  const atFloor = { ...computed, exporterBorneCents: computed.exporterBorneCents - 20 };
  assert.equal(CustomsEngine.marginCheck(desk.filing, atFloor, desk.vault.values).status, "pass");
  assert.equal(preview.marginGuardrail, "warn");
  const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Demo Declarant" };
  assert.equal(desk.submitForApproval(args).field, "acknowledgeMarginWarning");
  assert.equal((await desk.sealCustomsFiling(args)).field, "acknowledgeMarginWarning");
  assert.equal(desk.sealed, null);
});

test("the stress test warns, and no private figure reaches HarborQuote or a model-visible result", async () => {
  const desk = loaded("tight-margin");
  // A distinctive tax ID, so any copy of it would show.
  desk.updateVault({ taxId: "VN-TAX-0399517" });
  const secrets = [desk.vault.values.taxId, "5689", "56.89", "1200", "12%"];
  const request = desk.freightRequest("OCEAN");
  assert.deepEqual(Object.keys(request.args).sort(), ["cargoClass", "destinationPort", "grossKg", "mode", "originPort", "volumeM3"]);
  for (const value of secrets) {
    assert.ok(!flatten(request).join(" ").includes(value), `${value} would go to HarborQuote`);
  }
  desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken });
  for (const doc of desk.documents()) {
    desk.attestDocument(doc.id, true);
  }
  const preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, true, preview.reason);
  assert.equal(preview.marginGuardrail, "warn");
  const { sly_data: privatePart, ...visible } = preview;
  assert.match(privatePart.private_margin_check, /floor of 12%/);
  assert.ok(!JSON.stringify(visible).includes("floor of"), "the figures stay in sly_data");
  assert.ok(!JSON.stringify(desk.getExportState()).includes("5689"));
  const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" };
  assert.equal((await desk.sealCustomsFiling(args)).field, "acknowledgeMarginWarning");
  const receipt = await desk.sealCustomsFiling({ ...args, acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, true);
  const bundle = await CustomsSeal.exportBundle(desk.sealed, webcrypto.subtle);
  assert.deepEqual(CustomsSeal.privateKeysIn(bundle), []);
  assert.ok(!JSON.stringify(bundle).includes(desk.sealed.commitmentNonce), "the commitment nonce stays private");
});

test("editing a lane releases it, loading starts a fresh draft, and unknown lanes are refused", () => {
  const desk = loaded("tokyo");
  desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken });
  desk.attestDocument("invoice", true);
  desk.addOrUpdateCargo({ lines: [{ sku: "SQUID-LOLIGO", quantity: 801 }] });
  assert.equal(desk.activeCorridor(), null);
  const version = desk.version;
  assert.equal(desk.loadCorridor("felixstowe").version, version + 1);
  const state = desk.getExportState();
  assert.equal(state.freightQuote, null);
  assert.ok(state.documents.every(doc => !doc.onFile));
  assert.equal(desk.loadCorridor("hamburg").ok, false);
  assert.equal(desk.activeCorridor(), "felixstowe");
  // Editing the filing never edits the preset it came from.
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 5 }] });
  assert.equal(CustomsData.CORRIDORS[2].draft.lines[0].quantity, 2000);
});
