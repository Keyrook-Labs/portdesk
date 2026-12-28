// PortDesk's tariff engine: HS classification, duty, fee and VAT math worked out by hand,
// Incoterm splits, cube math and the SHA-256 implementation.
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import test from "node:test";
import { CustomsEngine } from "../site/customs-engine.js";
import { CustomsData } from "../site/customs-data.js";
import { Digest } from "../site/digest.js";
import { Digest as PeerDigest } from "../peer/digest.js";
import { ClearanceDesk } from "../site/app.js";
import { fixedClock, quoteFor } from "./helpers.mjs";

test("sync SHA-256 matches node:crypto and Web Crypto on padding edge cases", async () => {
  for (const text of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "Cảng Cát Lái ✓".repeat(40)]) {
    const expected = createHash("sha256").update(text).digest("hex");
    assert.equal(Digest.sha256Hex(text), expected);
    assert.equal(PeerDigest.sha256Hex(text), expected, "HarborQuote's copy agrees");
    const subtle = Buffer.from(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex");
    assert.equal(Digest.sha256Hex(text), subtle);
  }
  assert.equal(Digest.canonical({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
});

test("every SKU has a real 6-digit HS code, a title and a rate for all five lanes", () => {
  assert.equal(CustomsData.SKUS.length, 10);
  assert.deepEqual(new Set(CustomsData.SKUS.map(sku => sku.sector)), new Set(["cold_chain", "electronics", "medical", "industrial"]));
  for (const sku of CustomsData.SKUS) {
    assert.match(sku.hs, /^\d{6}$/);
    assert.ok(CustomsData.HS_TITLES[sku.hs]);
    for (const lane of CustomsData.destinationIds()) {
      const row = CustomsData.TARIFF[sku.hs][lane];
      assert.ok(Number.isInteger(row.mfn) && Number.isInteger(row.pref) && row.pref <= row.mfn, `${sku.id} → ${lane}`);
    }
  }
});

test("classify frozen shrimp into the EU: 0306.17, MFN 12% vs EVFTA 3.4%, CIF basis, documents", () => {
  const result = CustomsEngine.classify("SHRIMP-1620", "EU", 100);
  assert.equal(result.ok, true);
  assert.equal(result.hsCode, "0306.17");
  assert.equal(result.mfnRate, "12%");
  assert.equal(result.preferentialRate, "3.4%");
  assert.equal(result.appliedRate, "3.4%");
  assert.equal(result.valuationBasis, "CIF");
  // 100 cartons × $98.00 = $9,800.00; 3.4% = $333.20 on the goods value alone.
  assert.equal(result.goodsValue, "$9,800.00");
  assert.equal(result.dutyOnGoodsValue, "$333.20");
  assert.equal(result.importVatRate, "9%");
  assert.ok(result.requiredDocuments.includes("REX origin statement or EUR.1 (EVFTA)"));
  assert.ok(result.requiredDocuments.includes("Veterinary health certificate (NAFIQAD)"));
  const mfn = CustomsEngine.classify("SHRIMP-1620", "EU", 100, false);
  assert.equal(mfn.appliedRate, "12%");
  assert.equal(mfn.dutyOnGoodsValue, "$1,176.00");
  assert.ok(!mfn.requiredDocuments.some(doc => doc.includes("REX")), "no origin proof without a preference claim");
  assert.equal(CustomsEngine.classify("NOPE", "EU").ok, false);
  assert.equal(CustomsEngine.classify("SHRIMP-1620", "XX").ok, false);
});

test("US mangoes carry the 6.6¢/kg specific duty; US has no agreement and no VAT", () => {
  // 100 cartons × 5 kg net × 6.6¢ = 3,300¢.
  const result = CustomsEngine.classify("MANGO-CATCHU", "US", 100);
  assert.equal(result.dutyOnGoodsValueCents, 3300);
  assert.equal(result.agreement, null);
  assert.equal(result.importVatRate, "0%");
  assert.ok(result.requiredDocuments.includes("Phytosanitary certificate (PPD Vietnam)"));
  assert.ok(result.requiredDocuments.includes("FDA Prior Notice confirmation"));
});

test("EU CIF filing: freight and insurance spread by value, duty and VAT by line, worked by hand", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const quote = quoteFor(desk);
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quote.quoteToken }).ok, true);
  const computed = CustomsEngine.compute(desk.filing);
  // Goods: 1200 × $98 + 300 × $210 = $180,600.00. Main freight $5,850.00.
  assert.equal(computed.goodsValueCents, 18060000);
  assert.equal(computed.mainFreightCents, 585000);
  // Insurance: 0.20% of 110% of (goods + main freight) = 0.002 × 1.1 × 18,645,000¢.
  assert.equal(computed.insuranceCents, 41019);
  // Shrimp CIF = 11,760,000 + round(626,019 × 11,760,000 / 18,060,000) = 12,167,640¢; 3.4% duty.
  assert.equal(computed.lines[0].dutyCents, 413700);
  assert.equal(computed.lines[1].dutyCents, 0, "tuna loins enter at the EVFTA 0% rate");
  // VAT 9% (food) on CIF + duty: 1,132,321 + 586,654.
  assert.equal(computed.importVatCents, 1132321 + 586654);
  // CIF: export filing $45 + origin $300 + main $5,850 + insurance $410.19.
  assert.equal(computed.totalPayableCents, 4500 + 30000 + 585000 + 41019);
  assert.equal(computed.totalPayable, "$6,605.19");
});

test("US entry: duty on the FOB value, MPF with floor and cap, HMF only by ocean", () => {
  const base = { destination: "US", incoterm: "DDP", claimPreference: true, freightQuote: null };
  const bearings = CustomsEngine.compute({ ...base, lines: [{ sku: "BRG-6205-50", quantity: 1000 }] });
  assert.equal(bearings.dutiesCents, 864000, "9% of $96,000.00");
  assert.deepEqual(bearings.feeLines.map(fee => fee.amountCents), [33254, 12000], "MPF 0.3464% and HMF 0.125%");
  const small = CustomsEngine.compute({ ...base, lines: [{ sku: "GW-IOT-5G", quantity: 10 }] });
  assert.equal(small.feeLines[0].amountCents, CustomsData.US_FEES.mpfMinCents, "MPF floor");
  const large = CustomsEngine.compute({ ...base, lines: [{ sku: "MCU-M7-REEL", quantity: 100 }] });
  assert.equal(large.feeLines[0].amountCents, CustomsData.US_FEES.mpfMaxCents, "MPF cap");
  const air = CustomsEngine.compute({ ...base, lines: [{ sku: "BRG-6205-50", quantity: 1000 }], freightQuote: { mode: "AIR", mainFreightCents: 0, originChargesCents: 0, destinationChargesCents: 0, totalCents: 0 } });
  assert.equal(air.feeLines.length, 1, "no HMF on an air entry");
});

test("Incoterms split who pays: FOB < CIF < DDP, and FOB is origin charges plus filing", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken });
  const totals = {};
  for (const incoterm of ["FOB", "CIF", "DDP"]) {
    totals[incoterm] = CustomsEngine.compute({ ...desk.filing, incoterm }).totalPayableCents;
  }
  assert.equal(totals.FOB, 30000 + 4500);
  assert.ok(totals.FOB < totals.CIF && totals.CIF < totals.DDP);
  const ddp = CustomsEngine.compute({ ...desk.filing, incoterm: "DDP" });
  assert.equal(totals.DDP, totals.CIF + 44000 + ddp.dutiesCents + ddp.feesCents + ddp.importVatCents + CustomsData.DDP_BROKERAGE_CENTS);
});

test("one filing ships under one temperature regime; cube math picks the equipment", () => {
  const mixed = CustomsEngine.profile([{ sku: "SHRIMP-1620", quantity: 10 }, { sku: "MANGO-CATCHU", quantity: 10 }]);
  assert.equal(mixed.ok, false);
  assert.match(mixed.reason, /one temperature regime/);
  const dg = CustomsEngine.profile([{ sku: "LIB-48V-2K", quantity: 100 }, { sku: "BRG-6205-50", quantity: 10 }]);
  assert.equal(dg.cargoClass, "dangerous");
  assert.equal(CustomsEngine.cubePlan(dg).equipment, "20GP", "4.12 m³ and 1,955 kg fit a 20′");
  const pumps = CustomsEngine.profile([{ sku: "PUMP-CF-7K5", quantity: 400 }]);
  const plan = CustomsEngine.cubePlan(pumps);
  // 168 m³ and 38,400 kg: three 40′ HC by volume (68 m³ each).
  assert.deepEqual([plan.equipment, plan.count], ["40HC", 3]);
  assert.equal(plan.airChargeableKg, Math.max(38400, Math.ceil(168 * 167)));
});
