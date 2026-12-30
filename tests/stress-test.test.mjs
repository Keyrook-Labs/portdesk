// Tests for PortDesk v2.4.0 FX & freight stress-test sandbox.
import assert from "node:assert/strict";
import test from "node:test";
import { CustomsData } from "../site/customs-data.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { FxRates } from "../site/fx-rates.js";

const SAMPLE_FILING = {
  destination: "EU",
  incoterm: "DDP",
  claimPreference: true,
  lines: [
    { sku: CustomsData.SKUS[0].id, quantity: 800 },
    { sku: CustomsData.SKUS[1].id, quantity: 600 },
  ],
  freightQuote: {
    originChargesCents: 65000,
    mainFreightCents: 420000,
    destinationChargesCents: 78000,
    mode: "OCEAN",
  },
};

test("stressTest at 0% shock matches baseline exactly and never mutates the filing", () => {
  const before = JSON.stringify(SAMPLE_FILING);
  const res = CustomsEngine.stressTest(SAMPLE_FILING, { fxShockPct: 0, freightShockPct: 0, fxSnapshot: FxRates.FALLBACK });
  assert.equal(JSON.stringify(SAMPLE_FILING), before);
  assert.equal(res.deltaLandedCents, 0);
  assert.equal(res.deltaExporterCents, 0);
  assert.equal(res.baseRate, res.shockedRate);
  assert.equal(res.baseCustomsLocal, res.shockedCustomsLocal);
  assert.equal(res.ftaAgreement, "EVFTA");
  assert.ok(res.ftaCushionCents > 0);
});

test("freight surcharge increases CIF landed cost, insurance and VAT cascade; FX shock shifts destination settlement", () => {
  const res = CustomsEngine.stressTest(SAMPLE_FILING, { fxShockPct: 10, freightShockPct: 25, fxSnapshot: FxRates.FALLBACK });
  assert.equal(res.fxShockPct, 10);
  assert.equal(res.freightShockPct, 25);
  assert.ok(res.deltaLandedCents > 140000, "25% freight shock adds freight + insurance + CIF VAT cascade");
  assert.ok(res.deltaExporterCents > 140000, "under DDP exporter bears full freight and CIF VAT cascade");
  assert.ok(res.shockedRate > res.baseRate, "+10% FX shock raises EUR per USD rate");
  assert.notEqual(res.shockedCustomsLocal, res.baseCustomsLocal);
  const raw = JSON.stringify(res);
  assert.ok(!/wholesale|marginFloor|exporterTaxId|unitCost/i.test(raw), "stress test exposes zero private sly_data");
});

test("stressTest clamps extreme inputs and works cleanly on US lanes or drafts without freight", () => {
  const clamped = CustomsEngine.stressTest({ ...SAMPLE_FILING, destination: "US", freightQuote: null }, {
    fxShockPct: 99,
    freightShockPct: 200,
    fxSnapshot: FxRates.FALLBACK,
  });
  assert.equal(clamped.fxShockPct, 15);
  assert.equal(clamped.freightShockPct, 40);
  assert.equal(clamped.currency, "USD");
  assert.equal(clamped.shockedRate, 1);
  assert.equal(clamped.hasFreight, false);
  assert.equal(clamped.deltaLandedCents, 0);
});

test("stressMemo and stressEnvelope format boardroom-ready downside exposure with zero sly_data", () => {
  const memo = CustomsEngine.stressMemo(SAMPLE_FILING, { fxShockPct: 10, freightShockPct: 20, fxSnapshot: FxRates.FALLBACK });
  assert.match(memo, /PORTDESK SENSITIVITY MEMO · VNCLI -> NLRTM \(DDP\)/);
  assert.match(memo, /FX shock \+10% \| Freight surcharge \+20%/);
  assert.match(memo, /EVFTA vs MFN/);
  assert.match(memo, /0 private sly_data fields/);
  assert.doesNotMatch(memo, /wholesale|marginFloor|exporterTaxId|unitCost|nonce/i);

  const env = CustomsEngine.stressEnvelope(SAMPLE_FILING, FxRates.FALLBACK);
  assert.equal(env.scenario, "+10% FX / +20% Freight");
  assert.equal(env.incoterm, "DDP");
  assert.equal(env.currency, "EUR");
  assert.ok(env.landedDelta.startsWith("+$"));
  assert.match(env.ftaCushion, /EVFTA/);
});
