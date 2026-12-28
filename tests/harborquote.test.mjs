// HarborQuote: quote math by hand, sailing dates, LCL and air rules, the quote token that
// PortDesk checks, and the shared reads its bridge registers.
import assert from "node:assert/strict";
import test from "node:test";
import { FreightEngine } from "../peer/freight-engine.js";
import { QuoteDesk } from "../peer/quote-desk.js";
import { registerActions as registerPage } from "../peer/site-actions.js";
import { registerActions as registerBridge } from "../peer/bridge/bridge-actions.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { ClearanceDesk } from "../site/app.js";
import { FIXED_NOW, PEER_BASE, fixedClock, quoteFor, registryWith, runAction } from "./helpers.mjs";

const REEFER = { originPort: "VNCLI", destinationPort: "NLRTM", mode: "OCEAN", cargoClass: "frozen", grossKg: 19890, volumeM3: 51.9 };

test("FCL reefer VNCLI → NLRTM, worked by hand", () => {
  const quote = FreightEngine.quote(REEFER, FIXED_NOW);
  assert.equal(quote.ok, true);
  assert.equal(quote.equipment, "1 × 40′ reefer (40RF)");
  // Origin: THC $255 + B/L $45. Main: $5,150 + BAF $520 + reefer $180. Destination THC $440.
  assert.equal(quote.originCharges, "$300.00");
  assert.equal(quote.mainFreight, "$5,850.00");
  assert.equal(quote.destinationCharges, "$440.00");
  assert.equal(quote.totalCents, 659000);
  assert.equal(quote.congestion.bufferDays, 4);
  assert.equal(quote.plannedDoorDays, 34);
  assert.equal(quote.validUntil, "2026-03-17");
});

test("sailings: the next three Friday cutoffs, departing two days later", () => {
  const quote = FreightEngine.quote(REEFER, FIXED_NOW);
  // 2026-03-10 is a Tuesday; AE7 cuts off on Fridays.
  assert.deepEqual(quote.sailings.map(s => [s.cutoff, s.departure, s.arrival]), [
    ["2026-03-13", "2026-03-15", "2026-04-14"],
    ["2026-03-20", "2026-03-22", "2026-04-21"],
    ["2026-03-27", "2026-03-29", "2026-04-28"],
  ]);
});

test("general cargo picks a 20′ when it fits and 40′ HC containers when not; DG adds its surcharge", () => {
  const small = FreightEngine.quote({ ...REEFER, cargoClass: "general", grossKg: 9000, volumeM3: 20 }, FIXED_NOW);
  assert.equal(small.equipment, "1 × 20′ dry (20GP)");
  const big = FreightEngine.quote({ ...REEFER, cargoClass: "dangerous", grossKg: 30000, volumeM3: 100 }, FIXED_NOW);
  assert.equal(big.equipment, "2 × 40′ high-cube dry (40HC)");
  // 2 × ($2,750 + $470 BAF + $450 DG).
  assert.equal(big.mainFreight, "$7,340.00");
  assert.equal(FreightEngine.quote({ ...REEFER, equipment: "40HC" }, FIXED_NOW).ok, false, "frozen cargo needs a reefer");
});

test("LCL: W/M is the larger of m³ and tonnes, minimum 1, and reefer cargo is refused", () => {
  const lcl = FreightEngine.quote({ ...REEFER, mode: "LCL", cargoClass: "general", grossKg: 3200, volumeM3: 2.5 }, FIXED_NOW);
  // 3.2 W/M: origin CFS 3.2 × $14 + $45; main 3.2 × $68; destination 3.2 × $26.
  assert.equal(lcl.originCharges, "$89.80");
  assert.equal(lcl.mainFreight, "$217.60");
  assert.equal(lcl.destinationCharges, "$83.20");
  const tiny = FreightEngine.quote({ ...REEFER, mode: "LCL", cargoClass: "general", grossKg: 100, volumeM3: 0.2 }, FIXED_NOW);
  assert.equal(tiny.mainFreight, "$68.00", "minimum 1 W/M");
  const refused = FreightEngine.quote({ ...REEFER, mode: "LCL" }, FIXED_NOW);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /dry cargo only/);
});

test("air: volumetric weight at 167 kg/m³, cool-chain surcharge, flights from tomorrow", () => {
  const air = FreightEngine.quote({ originPort: "SGN", destinationPort: "AMS", mode: "AIR", cargoClass: "chilled", grossKg: 120, volumeM3: 1.2 }, FIXED_NOW);
  // 1.2 m³ × 167 = 200.4 → 201 kg chargeable, more than 120 kg gross.
  assert.equal(air.chargeableKg, 201);
  // Main: 201 × ($3.85 + $0.85 fuel + $0.12 screening + $0.65 cool chain) = $1,099.47.
  assert.equal(air.mainFreight, "$1,099.47");
  assert.equal(air.sailings[0].departure, "2026-03-11");
  assert.equal(FreightEngine.quote({ ...REEFER, mode: "AIR" }, FIXED_NOW).ok, false, "ports are not airports");
});

test("the quote token round-trips into PortDesk, and any edited amount fails its digest", () => {
  const quote = FreightEngine.quote(REEFER, FIXED_NOW);
  const parsed = CustomsEngine.parseQuoteToken(quote.quoteToken);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.quote.quoteId, quote.quoteId);
  assert.equal(parsed.quote.totalCents, quote.totalCents);
  const tampered = quote.quoteToken.replace(".585000.", ".485000.");
  assert.notEqual(tampered, quote.quoteToken);
  const refused = CustomsEngine.parseQuoteToken(tampered);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /digest does not match/);
  assert.equal(CustomsEngine.parseQuoteToken("HQ1.short").ok, false);
});

test("PortDesk refuses a quote for another lane or cargo, and marks an attached quote stale after a change", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const other = FreightEngine.quote({ ...REEFER, destinationPort: "USLAX" }, FIXED_NOW);
  const before = desk.getExportState();
  const refused = desk.addOrUpdateCargo({ freightQuoteToken: other.quoteToken });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /VNCLI → USLAX/);
  assert.deepEqual(desk.getExportState(), before, "a refusal changes nothing");
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk).quoteToken }).ok, true);
  desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 350 }] });
  const state = desk.getExportState();
  assert.equal(state.freightQuote.fitsFiling, false);
  assert.match(desk.previewClearanceFiling().reason, /freight quote covers/);
});

test("the bridge shares exactly the page's five reads, with the same schemas, to every origin", async () => {
  const scope = { base: PEER_BASE, network: "harborquote" };
  const page = await registryWith(registerPage, scope);
  const bridge = await registryWith(registerBridge, scope);
  const pageEntries = [...page.entries.values()];
  const bridgeEntries = [...bridge.entries.values()];
  assert.deepEqual(bridgeEntries.map(e => e.name), ["get_carrier_lanes", "quote_freight_shipment", "check_port_congestion", "quote_voyage", "compare_incoterms"]);
  for (const entry of bridgeEntries) {
    const own = pageEntries.find(e => e.name === entry.name);
    assert.equal(entry.effect, "read");
    assert.equal(entry.availability, "bridge");
    assert.deepEqual(entry.callerOrigins, ["*"]);
    assert.equal(own.availability, "local-only");
    assert.deepEqual(entry.inputSchema, own.inputSchema);
  }
  const receipt = await runAction(bridge, scope, "quote_freight_shipment", REEFER);
  assert.equal(receipt.status, "succeeded");
  assert.match(receipt.result.quoteToken, /^HQ1\.VNCLI\.NLRTM\.FCL\.40RF\.1\.frozen\./);
  const congestion = await runAction(bridge, scope, "check_port_congestion", { port: "NLRTM" });
  assert.equal(congestion.result.ports[0].level, "high");
  const lanes = new QuoteDesk({ clock: fixedClock }).getCarrierLanes({ originPort: "VNCLI" });
  assert.equal(lanes.ocean.length, 5);
  assert.equal(lanes.today, "2026-03-10");
});

test("quote_voyage: the same quote laid out by date, with the booking's HS codes", () => {
  const desk = new QuoteDesk({ clock: fixedClock });
  const voyage = desk.quoteVoyage({ ...REEFER, hsCodes: ["0306.17", "030487"] });
  assert.equal(voyage.ok, true);
  assert.equal(voyage.quoteToken, FreightEngine.quote(REEFER, FIXED_NOW).quoteToken);
  assert.deepEqual([voyage.total, voyage.equipment], ["$6,590.00", "1 × 40′ reefer (40RF)"]);
  // Friday cutoff, Sunday sailing, 30 days at sea, then Rotterdam's 4 buffer days.
  assert.deepEqual(voyage.voyage, { cutoffDate: "2026-03-13", departureDate: "2026-03-15", transitDays: 30, arrivalDate: "2026-04-14", bufferDays: 4, availableDate: "2026-04-18" });
  // 51.9 of 58.9 m³ and 19,890 of 26,500 kg.
  assert.deepEqual([voyage.load.cubePct, voyage.load.payloadPct, voyage.load.containers], [88, 75, 1]);
  assert.deepEqual(voyage.manifestHsCodes, ["0306.17", "030487"]);
  assert.deepEqual(desk.quoteVoyage({ ...REEFER, hsCodes: ["0306"] }), { ok: false, reason: "0306 is not a six-digit HS code.", field: "hsCodes" });
  assert.equal(desk.quoteVoyage({ ...REEFER, destinationPort: "AMS" }).ok, false, "a refused quote stays refused");
});

test("compare_incoterms: each side's freight under FOB, CIF and DDP, worked by hand", () => {
  const desk = new QuoteDesk({ clock: fixedClock });
  const split = desk.compareIncoterms(REEFER);
  assert.equal(split.ok, true);
  assert.equal(split.freightTotalCents, 659000);
  // Origin $300, main $5,850, destination $440.
  assert.deepEqual(split.incoterms.map(row => [row.incoterm, row.sellerPays, row.buyerPays]), [
    ["FOB", "$300.00", "$6,290.00"],
    ["CIF", "$6,150.00", "$440.00"],
    ["DDP", "$6,590.00", "$0.00"],
  ]);
  assert.deepEqual(split.incoterms[1].buyerCovers, ["Destination charges"]);
  for (const row of split.incoterms) {
    assert.equal(row.sellerPaysCents + row.buyerPaysCents, split.freightTotalCents);
  }
  // PortDesk puts the same freight legs on the exporter.
  const filing = new ClearanceDesk({ clock: fixedClock });
  filing.addOrUpdateCargo({ freightQuoteToken: quoteFor(filing).quoteToken });
  const paidByExporter = item => CustomsEngine.compute(filing.filing).breakdown.find(row => row.item.startsWith(item)).paidBy === "exporter";
  assert.deepEqual([paidByExporter("Origin charges"), paidByExporter("Main freight"), paidByExporter("Destination charges")], [true, true, false]);
  assert.equal(desk.compareIncoterms({ ...REEFER, mode: "LCL" }).ok, false);
});
