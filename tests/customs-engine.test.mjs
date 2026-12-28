// PortDesk's tariff engine: HS classification, duty, fee and VAT math worked out by hand,
// Incoterm splits, cube math, the SHA-256 implementation, ECB exchange rates, the
// FOB/CIF/DDP decision matrix and the trade-agreement saving.
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import test from "node:test";
import { CustomsEngine } from "../site/customs-engine.js";
import { CustomsData } from "../site/customs-data.js";
import { Digest } from "../site/digest.js";
import { Digest as PeerDigest } from "../peer/digest.js";
import { ClearanceDesk } from "../site/app.js";
import { FxRates } from "../site/fx-rates.js";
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

// A Frankfurter /v1/latest?base=USD response, as the API returns it.
const ECB_SAMPLE = { amount: 1.0, base: "USD", date: "2026-12-24", rates: { EUR: 0.93, GBP: 0.78278, JPY: 161.95, SGD: 1.2991 } };
const jsonResponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("FX: a Frankfurter response parses into a live snapshot; a malformed one is refused", () => {
  const parsed = FxRates.parse(ECB_SAMPLE);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.snapshot, { source: "live", date: "2026-12-24", rates: { USD: 1, EUR: 0.93, JPY: 161.95, GBP: 0.78278, SGD: 1.2991 }, reason: null });
  assert.equal(FxRates.label(parsed.snapshot), "Live ECB rates · 2026-12-24");
  assert.equal(FxRates.parse({ ...ECB_SAMPLE, base: "EUR" }).ok, false, "must be USD-based");
  assert.equal(FxRates.parse({ ...ECB_SAMPLE, date: "yesterday" }).ok, false);
  assert.match(FxRates.parse({ ...ECB_SAMPLE, rates: { EUR: 0.93, GBP: 0.78, JPY: 160 } }).reason, /SGD/);
  assert.equal(FxRates.parse({ ...ECB_SAMPLE, rates: { ...ECB_SAMPLE.rates, JPY: -1 } }).ok, false);
  assert.equal(FxRates.parse(null).ok, false);
});

test("FX: fetchLatest calls the public ECB endpoint and falls back, labelled, on error, HTTP failure or timeout", async () => {
  const calls = [];
  const live = await FxRates.fetchLatest({ fetchImpl: async (url, init) => { calls.push([url, init.signal instanceof AbortSignal]); return jsonResponse(ECB_SAMPLE); } });
  assert.deepEqual(calls, [["https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,JPY,GBP,SGD", true]]);
  assert.equal(live.source, "live");
  assert.equal(live.rates.EUR, 0.93);

  const offline = await FxRates.fetchLatest({ fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  assert.equal(offline.source, "fallback");
  assert.equal(offline.rates, FxRates.FALLBACK.rates);
  assert.match(offline.reason, /Failed to fetch/);
  assert.equal(FxRates.label(offline), "Reference fallback rates (offline)", "never labelled live");

  const down = await FxRates.fetchLatest({ fetchImpl: async () => jsonResponse({}, 503) });
  assert.equal(down.source, "fallback");
  assert.match(down.reason, /HTTP 503/);

  const garbled = await FxRates.fetchLatest({ fetchImpl: async () => jsonResponse({ base: "USD", date: "2026-12-24", rates: {} }) });
  assert.equal(garbled.source, "fallback");

  let aborted = false;
  const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }));
  const started = Date.now();
  const slow = await FxRates.fetchLatest({ fetchImpl: hang, timeoutMs: 30 });
  assert.equal(slow.source, "fallback");
  assert.match(slow.reason, /timed out after 30 ms/);
  assert.equal(aborted, true, "the request is aborted, not left running");
  assert.ok(Date.now() - started < 1000);
  assert.equal(FxRates.TIMEOUT_MS, 4000);
});

test("FX: load() replaces the current snapshot and notifies listeners", async () => {
  const before = FxRates.current;
  assert.equal(FxRates.label(before), "Reference fallback rates (fetching live ECB…)", "pending before the first fetch");
  const seen = [];
  const stop = FxRates.subscribe(snapshot => seen.push(snapshot.source));
  try {
    await FxRates.load({ fetchImpl: async () => jsonResponse(ECB_SAMPLE) });
    assert.equal(FxRates.current.source, "live");
    await FxRates.load({ fetchImpl: async () => { throw new Error("offline"); } });
    assert.equal(FxRates.label(), "Reference fallback rates (offline)");
    assert.deepEqual(seen, ["live", "fallback"]);
  } finally {
    stop();
    FxRates.current = before;
  }
});

test("FX: conversion and formatting in USD, EUR, JPY, GBP and SGD", () => {
  const snapshot = FxRates.parse(ECB_SAMPLE).snapshot;
  assert.equal(FxRates.convert(2134000, "EUR", snapshot), 1984620);
  assert.equal(FxRates.money(2134000, "EUR", snapshot), "€19,846.20 EUR");
  assert.equal(FxRates.money(2134000, "JPY", snapshot), "¥3,456,013 JPY", "yen has no minor unit");
  assert.equal(FxRates.money(2134000, "GBP", snapshot), "£16,704.53 GBP");
  assert.equal(FxRates.money(2134000, "SGD", snapshot), "S$27,722.79 SGD");
  assert.equal(FxRates.money(2134000, "USD", snapshot), "$21,340.00 USD");
  assert.equal(FxRates.format(-505, "EUR"), "−€5.05 EUR");
  assert.equal(FxRates.format(7, "GBP"), "£0.07 GBP");
  assert.equal(CustomsEngine.dual(2134000, "EU", snapshot), "$21,340.00 USD · €19,846.20 EUR");
  assert.equal(CustomsEngine.dual(2134000, "US", snapshot), "$21,340.00 USD", "US entries settle in USD only");
  assert.deepEqual(Object.values(FxRates.CURRENCY_BY_DESTINATION), ["USD", "EUR", "JPY", "SGD", "GBP"]);
});

test("FX: the read actions expose the active rate and its source, and nothing private", () => {
  const snapshot = FxRates.parse(ECB_SAMPLE).snapshot;
  const result = CustomsEngine.classify("SHRIMP-1620", "EU", 100, true, snapshot);
  assert.deepEqual([result.settlement.currency, result.settlement.rateFromUsd, result.settlement.source, result.settlement.label], ["EUR", 0.93, "live", "Live ECB rates · 2026-12-24"]);
  // $9,800.00 × 3.4% = $333.20 → €309.88.
  assert.equal(result.settlement.dutyOnGoodsValue, "€309.88 EUR");
  assert.equal(CustomsEngine.classify("SHRIMP-1620", "EU", 100).settlement, undefined, "no FX without a snapshot (the bridge frame)");

  const desk = new ClearanceDesk({ clock: fixedClock });
  const before = FxRates.current;
  FxRates.current = snapshot;
  try {
    const fx = desk.getExportState().fx;
    assert.deepEqual([fx.currency, fx.rateFromUsd, fx.source, fx.date], ["EUR", 0.93, "live", "2026-12-24"]);
    assert.match(fx.customsSettlement, /^\$[\d,]+\.\d{2} USD · €[\d,]+\.\d{2} EUR$/);
    assert.equal(fx.exporterPays, null, "no exporter total before a freight quote");
    assert.equal(desk.classifyAndCalculateDuties({ sku: "TUNA-LOIN-YF", destination: "JP" }).settlement.currency, "JPY");
  } finally {
    FxRates.current = before;
  }
  assert.equal(desk.getExportState().fx.source, "fallback");
  assert.equal(desk.getExportState().fx.label.startsWith("Live"), false, "fallback is never labelled live");
});

test("decision matrix: FOB < CIF < DDP for the exporter, same goods and the same landed cost", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  assert.equal(desk.getExportState().incotermComparison, null, "needs a freight quote");
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken }).ok, true);
  const [fob, cif, ddp] = CustomsEngine.incotermMatrix(desk.filing);
  assert.deepEqual([fob.incoterm, cif.incoterm, ddp.incoterm], ["FOB", "CIF", "DDP"]);
  assert.ok(fob.exporterPaysCents < cif.exporterPaysCents && cif.exporterPaysCents < ddp.exporterPaysCents);
  assert.ok(fob.buyerPaysCents > cif.buyerPaysCents && cif.buyerPaysCents > ddp.buyerPaysCents);
  assert.equal(ddp.buyerPaysCents, 0, "under DDP the buyer pays only the invoice");
  for (const column of [fob, cif, ddp]) {
    assert.equal(column.goodsValueCents, fob.goodsValueCents);
    assert.equal(column.landedCostCents, fob.landedCostCents);
    assert.equal(column.goodsValueCents + column.exporterPaysCents + column.buyerPaysCents, column.landedCostCents);
    const computed = CustomsEngine.compute({ ...desk.filing, incoterm: column.incoterm });
    assert.equal(column.exporterPaysCents, computed.totalPayableCents, `${column.incoterm} matches the ledger total`);
  }
  const quote = desk.filing.freightQuote;
  const computed = CustomsEngine.compute(desk.filing);
  assert.equal(fob.exporterPaysCents, quote.originChargesCents + CustomsData.EXPORT_FILING_FEE_CENTS);
  assert.equal(cif.exporterPaysCents - fob.exporterPaysCents, quote.mainFreightCents + computed.insuranceCents);
  assert.deepEqual(desk.getExportState().incotermComparison.map(column => [column.incoterm, column.active]), [["FOB", false], ["CIF", true], ["DDP", false]]);
});

test("FTA saving: EVFTA vs MFN worked out by hand, plus the unclaimed and no-agreement cases", () => {
  // 100 cartons of shrimp ($9,800) and 10 of tuna ($2,100), no freight, so CIF = goods.
  const filing = { destination: "EU", incoterm: "CIF", claimPreference: true, freightQuote: null, lines: [{ sku: "SHRIMP-1620", quantity: 100 }, { sku: "TUNA-LOIN-YF", quantity: 10 }] };
  const saving = CustomsEngine.ftaSavings(filing);
  // MFN: 12% × 980,000¢ + 18% × 210,000¢ = 117,600 + 37,800. EVFTA: 3.4% × 980,000¢ = 33,320.
  assert.equal(saving.dutySavingsCents, 117600 + 37800 - 33320);
  assert.equal(saving.dutySavings, "$1,220.80");
  // Import VAT is 9% (food) on CIF + duty: 9% × 122,080¢ = 10,987.2¢, rounded line by line.
  assert.equal(saving.vatSavingsCents, 10987);
  assert.deepEqual(saving.mfnRates, ["12%", "18%"]);
  assert.equal(saving.text, "Claiming EVFTA (EUR.1 / REX) saves $1,220.80 in EU import duties vs MFN 12% / 18%.");
  const unclaimed = CustomsEngine.ftaSavings({ ...filing, claimPreference: false });
  assert.equal(unclaimed.dutySavingsCents, saving.dutySavingsCents, "the saving does not depend on the current claim");
  assert.match(unclaimed.text, /would save \$1,220\.80 .* This filing pays MFN\./);
  const uk = CustomsEngine.ftaSavings({ ...filing, destination: "GB", lines: [{ sku: "SHRIMP-1620", quantity: 100 }] });
  assert.equal(uk.text, "Claiming UKVFTA (EUR.1 / origin statement) saves $842.80 in UK import duties vs MFN 12%.");
  const us = CustomsEngine.ftaSavings({ ...filing, destination: "US" });
  assert.equal(us.applies, false);
  assert.match(us.text, /no trade agreement with the US/);
  const zero = CustomsEngine.ftaSavings({ ...filing, destination: "SG" });
  assert.deepEqual([zero.applies, zero.dutySavingsCents], [false, 0]);
  assert.match(zero.text, /0% MFN/);
});
