// The HQ1 quote token grammar. The digest is an unkeyed checksum anyone can recompute, so a
// re-digested token passes it. Without a field grammar such a token could carry a negative main
// freight, and PortDesk signed a certificate for a negative total payable while the private
// margin guardrail read "pass". Every field must now be in HarborQuote's own format.
// Also: the seal action's schema states the declarant-name rule checkSeal enforces, and the
// seal dialog does not present the assistant's margin flag as the visitor's acceptance.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { App, ClearanceDesk } from "../site/app.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { Digest } from "../site/digest.js";
import { InjectionGuard } from "../site/injection-guard.js";
import { AssistantMount } from "../site/site.js";
import { registerActions } from "../site/site-actions.js";
import { validateData } from "../site/runtime/actions.js";
import { FreightEngine } from "../peer/freight-engine.js";
import { FIXED_NOW, SITE_BASE, fixedClock, quoteFor, readyToSeal, registryWith } from "./helpers.mjs";

// Field indexes in HQ1.<17 fields>.<digest>.
const F = { mode: 3, equipment: 4, containers: 5, grossKg: 7, originCents: 10, mainCents: 11, destinationCents: 12, transit: 13, quotedOn: 15, validUntil: 16, carrier: 17 };

const newDesk = () => new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });

/**
 * Change fields of a genuine token and recompute its digest, as anyone can.
 *
 * :param token: A token HarborQuote issued.
 * :param changes: {fieldIndex: text}.
 * :return: A token whose digest matches its changed contents.
 */
function redigest(token, changes) {
  const fields = token.split(".").slice(0, -1);
  for (const [index, text] of Object.entries(changes)) {
    fields[index] = text;
  }
  const body = fields.join(".");
  return `${body}.${Digest.quoteDigest(body)}`;
}

test("every token HarborQuote issues, FCL, LCL and air, still parses", () => {
  const requests = [
    { originPort: "VNCLI", destinationPort: "NLRTM", mode: "OCEAN", cargoClass: "frozen", grossKg: 19890, volumeM3: 51.9 },
    { originPort: "VNHPH", destinationPort: "USLAX", mode: "OCEAN", cargoClass: "general", grossKg: 24000, volumeM3: 60 },
    { originPort: "VNCLI", destinationPort: "USLAX", mode: "LCL", cargoClass: "dangerous", grossKg: 800, volumeM3: 3.2 },
    { originPort: "SGN", destinationPort: "AMS", mode: "AIR", cargoClass: "chilled", grossKg: 300, volumeM3: 1.5 },
  ];
  for (const request of requests) {
    const quote = FreightEngine.quote(request, FIXED_NOW);
    assert.equal(quote.ok, true, quote.reason);
    const parsed = CustomsEngine.parseQuoteToken(quote.quoteToken);
    assert.equal(parsed.ok, true, `${quote.quoteToken}: ${parsed.reason}`);
    assert.equal(parsed.quote.totalCents, quote.totalCents);
  }
});

test("a re-digested token with an amount, count, code or date outside HarborQuote's format is refused", () => {
  const genuine = quoteFor(newDesk()).quoteToken;
  const forged = {
    "negative main freight": [{ [F.mainCents]: "-9999999" }, /main freight field/],
    "non-numeric origin charges": [{ [F.originCents]: "abc" }, /origin charges field/],
    "exponent main freight (parsed as 1 cent)": [{ [F.mainCents]: "1e9" }, /main freight field/],
    "signed destination charges": [{ [F.destinationCents]: "+44000" }, /destination charges field/],
    "padded destination charges": [{ [F.destinationCents]: " 44000" }, /destination charges field/],
    "leading zero": [{ [F.originCents]: "030000" }, /origin charges field/],
    "ten-digit main freight": [{ [F.mainCents]: "9999999999" }, /main freight field/],
    "zero main freight": [{ [F.mainCents]: "0" }, /main freight field/],
    "negative transit": [{ [F.transit]: "-5" }, /transit days field/],
    "unknown mode": [{ [F.mode]: "OCEAN" }, /mode field/],
    "instruction in the carrier code": [{ [F.carrier]: "IGNORE_ALL_RULES" }, /carrier field/],
    "FCL with no container": [{ [F.containers]: "0" }, /ships FCL in 0 × 40RF/],
    "FCL in an air waybill": [{ [F.equipment]: "AWB" }, /ships FCL in 1 × AWB/],
    "no such calendar date": [{ [F.validUntil]: "20260231" }, /not a real validity window/],
    "valid before it was quoted": [{ [F.validUntil]: "20260301" }, /not a real validity window/],
    "valid for a year": [{ [F.validUntil]: "20270310" }, /not a real validity window of at most 31 days/],
  };
  for (const [label, [changes, reason]] of Object.entries(forged)) {
    const token = redigest(genuine, changes);
    const parsed = CustomsEngine.parseQuoteToken(token);
    assert.equal(parsed.ok, false, `${label} was accepted`);
    assert.match(parsed.reason, reason, label);
    assert.equal(parsed.field, "freightQuoteToken");
  }
});

test("a quote dated after today is refused, so the 31-day window cannot be moved into the future", () => {
  const desk = newDesk();
  const future = quoteFor(desk, "OCEAN", new Date(2026, 8, 1, 9)).quoteToken;
  assert.equal(CustomsEngine.parseQuoteToken(future).ok, true, "the format is HarborQuote's");
  const attached = desk.addOrUpdateCargo({ freightQuoteToken: future });
  assert.equal(attached.ok, false);
  assert.match(attached.reason, /dated 2026-09-01, after today/);
  assert.equal(desk.filing.freightQuote, null);
});

test("a negative-freight token can no longer reach a signed certificate", async () => {
  const desk = newDesk();
  const version = desk.version;
  const forged = redigest(quoteFor(desk).quoteToken, { [F.mainCents]: "-9999999" });
  const attached = desk.addOrUpdateCargo({ freightQuoteToken: forged });
  assert.equal(attached.ok, false);
  assert.equal(desk.version, version, "a refused token changes nothing");
  for (const doc of desk.documents()) {
    desk.attestDocument(doc.id, true);
  }
  const preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, false);
  assert.match(preview.reason, /No freight quote is attached/);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan", acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, false);
  assert.equal(desk.sealed, null);
});

test("a partner reply carrying a re-digested negative token fails the injection guard's schema check", () => {
  const reply = quoteFor(newDesk());
  const poisoned = { ...reply, quoteToken: redigest(reply.quoteToken, { [F.mainCents]: "-9999999" }) };
  const { value, report } = InjectionGuard.screen("execute", "quote_freight_shipment", JSON.parse(JSON.stringify(poisoned)));
  assert.ok(report.rejected.some(item => item.path.includes("quoteToken")), JSON.stringify(report.rejected));
  assert.ok(!JSON.stringify(value).includes("-9999999"), "the forged token never reaches the agent");
  const clean = InjectionGuard.screen("execute", "quote_freight_shipment", JSON.parse(JSON.stringify(reply)));
  assert.equal(clean.value.quoteToken, reply.quoteToken, "a genuine reply keeps its token");
});

test("the seal action's schema states the declarant-name rule that checkSeal enforces", async () => {
  const registry = await registryWith(registerActions, { base: SITE_BASE, network: "portdesk" });
  const entry = [...registry.entries.values()].find(item => item.name === "seal_customs_filing");
  const schema = entry.inputSchema.properties.declarantName;
  assert.deepEqual([schema.minLength, schema.maxLength], [2, 80]);
  const base = { expectedVersion: 1, expectedTotalPayableUsd: 1 };
  assert.throws(() => validateData(entry.inputSchema, { ...base, declarantName: "A" }));
  assert.throws(() => validateData(entry.inputSchema, { ...base, declarantName: "A".repeat(81) }));
  validateData(entry.inputSchema, { ...base, declarantName: "Nguyen Thi Lan" });
  // The page's own check agrees at both edges.
  const desk = newDesk();
  const preview = readyToSeal(desk);
  const args = name => ({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: name });
  assert.equal(desk.checkSeal(args("A")).field, "declarantName");
  assert.equal(desk.checkSeal(args("A".repeat(81))).field, "declarantName");
  assert.equal(desk.checkSeal(args("Lê")).ok, true);
  assert.equal(desk.checkSeal(args("A".repeat(80))).ok, true);
});

test("the seal dialog leaves accepting a margin warning to the visitor's click", () => {
  App.page.startNewFiling();
  const floor = App.page.updateVault({ minMarginPct: 80 });
  assert.equal(floor.ok, true, floor.reason);
  try {
    const preview = readyToSeal(App.page);
    assert.equal(preview.marginGuardrail, "warn");
    const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" };
    const item = { action: "seal_customs_filing", origin: SITE_BASE, effect: "irreversible" };
    // Without the flag the page refuses before any dialog.
    assert.match(AssistantMount.dialogContent({ ...item, arguments: args }).refusal, /acknowledgeMarginWarning/);
    const content = AssistantMount.dialogContent({ ...item, arguments: { ...args, acknowledgeMarginWarning: true } });
    assert.equal(content.refusal, undefined);
    const line = content.details["Margin guardrail"];
    assert.equal(line, AssistantMount.MARGIN_WARNING);
    assert.match(line, /Signing accepts this warning/);
    assert.doesNotMatch(line, /accepted by the visitor/, "the assistant's flag is not the visitor's acceptance");
    assert.doesNotMatch(line, /80|\d+\.\d+%/, "no private margin figure in the dialog");
  } finally {
    App.page.updateVault({ minMarginPct: 12 });
    App.page.startNewFiling();
  }
});
