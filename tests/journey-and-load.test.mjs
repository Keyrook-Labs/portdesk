// The container load gauge (payload, cube, split alerts), the four-step clearance journey
// and HarborQuote's voyage schedule, with the figures worked out by hand.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { CustomsEngine } from "../site/customs-engine.js";
import { ClearanceJourney } from "../site/journey.js";
import { ClearanceDesk } from "../site/app.js";
import { FreightEngine } from "../peer/freight-engine.js";
import { FIXED_NOW, fixedClock, quoteFor, readyToSeal } from "./helpers.mjs";

const loadOf = lines => CustomsEngine.containerLoad(CustomsEngine.profile(lines));
const reefer = (grossKg, volumeM3) => CustomsEngine.containerLoad({ grossKg, volumeM3, cargoClass: "frozen" });

test("the seeded reefer load is 75% of the 26,500 kg payload and 88% of the 58.9 m³ cube", () => {
  // 1,200 × 11.2 kg + 300 × 21.5 kg = 19,890 kg; 1,200 × 0.032 + 300 × 0.045 = 51.9 m³.
  const load = loadOf(ClearanceDesk.SEED.lines);
  assert.deepEqual(
    [load.equipment, load.containers, load.grossKg, load.maxPayloadKg, load.payloadPct, load.volumeM3, load.usableM3, load.cubePct, load.overPayload, load.overCube],
    ["40RF", 1, 19890, 26500, 75, 51.9, 58.9, 88, false, false]);
});

test("too much cube or too much weight splits the load into two reefers", () => {
  // 67.9 m³ is over the cube; 25,490 kg still fits one box by weight.
  const bulky = loadOf([{ sku: "SHRIMP-1620", quantity: 1700 }, { sku: "TUNA-LOIN-YF", quantity: 300 }]);
  assert.deepEqual([bulky.containers, bulky.cubePct, bulky.overCube, bulky.payloadPct, bulky.overPayload], [2, 115, true, 96, false]);
  assert.deepEqual([bulky.splitPayloadPct, bulky.splitCubePct], [48, 58]);
  // 1,300 cartons of tuna: 27,950 kg is over the payload in 58.5 m³.
  const heavy = loadOf([{ sku: "TUNA-LOIN-YF", quantity: 1300 }]);
  assert.deepEqual([heavy.containers, heavy.payloadPct, heavy.overPayload, heavy.cubePct, heavy.overCube], [2, 105, true, 99, false]);
  assert.deepEqual([heavy.splitPayloadPct, heavy.splitCubePct], [53, 50]);
});

test("the limits themselves fit one box; anything over shows at least 101% and splits", () => {
  const full = reefer(26500, 58.9);
  assert.deepEqual([full.containers, full.payloadPct, full.cubePct, full.overPayload, full.overCube], [1, 100, 100, false, false]);
  const kg = reefer(26501, 58.9);
  assert.deepEqual([kg.containers, kg.payloadPct, kg.overPayload], [2, 101, true]);
  const m3 = reefer(20000, 58.91);
  assert.deepEqual([m3.containers, m3.cubePct, m3.overCube], [2, 101, true]);
  // Exact multiples never round up to an extra box.
  assert.equal(reefer(20000, 117.8).containers, 2);
  assert.equal(reefer(20000, 117.81).containers, 3);
  assert.equal(reefer(79500, 100).containers, 3);
});

test("dry cargo is gauged against the dry box PortDesk plans, not a reefer", () => {
  const pumps = loadOf([{ sku: "PUMP-CF-7K5", quantity: 100 }]);
  // 42 m³ and 9,600 kg in one 40′ high-cube (68 m³, 26,500 kg).
  assert.deepEqual([pumps.equipment, pumps.containers, pumps.cubePct, pumps.payloadPct], ["40HC", 1, 62, 36]);
  const small = loadOf([{ sku: "GW-IOT-5G", quantity: 10 }]);
  assert.equal(small.equipment, "20GP");
});

test("HarborQuote plans the same number of reefers as PortDesk's gauge", () => {
  for (const [grossKg, volumeM3] of [[19890, 51.9], [26500, 58.9], [26501, 40], [27950, 58.5], [20000, 58.91], [20000, 117.8], [60000, 90]]) {
    const plan = FreightEngine.plan("frozen", grossKg, volumeM3);
    assert.equal(plan.equipment, "40RF");
    assert.equal(plan.count, reefer(grossKg, volumeM3).containers, `${grossKg} kg, ${volumeM3} m³`);
  }
});

const tones = state => ClearanceJourney.steps(state).steps.map(step => step.tone);

test("the journey walks cargo, quote, documents and seal in order", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  let journey = ClearanceJourney.steps(desk.getExportState());
  assert.deepEqual(journey.steps.map(step => [step.number, step.title, step.done]), [[1, "Cargo & HS", true], [2, "Freight Quote", false], [3, "Compliance Docs", false], [4, "Cryptographic Seal", false]]);
  assert.equal(journey.next, "freight");
  assert.deepEqual(tones(desk.getExportState()), ["done", "todo", "todo", "locked"]);
  assert.equal(journey.steps[0].ref, "0306.17 · 0304.87");
  assert.equal(journey.steps[1].status, "Pending");
  assert.equal(journey.steps[2].status, "0 / 5 on file");

  const quote = quoteFor(desk);
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quote.quoteToken }).ok, true);
  journey = ClearanceJourney.steps(desk.getExportState());
  assert.equal(journey.next, "documents");
  assert.deepEqual([journey.steps[1].status, journey.steps[1].ref], ["Digest Verified", `HQ-…-${quote.quoteId.split("-").pop()}`]);

  const documents = desk.documents();
  for (const doc of documents.slice(0, 4)) {
    desk.attestDocument(doc.id, true);
  }
  journey = ClearanceJourney.steps(desk.getExportState());
  assert.equal(journey.steps[2].status, "4 / 5 on file");
  assert.match(journey.steps[2].hint, /^Tick the last document you hold/);
  desk.attestDocument(documents[4].id, true);
  journey = ClearanceJourney.steps(desk.getExportState());
  assert.deepEqual(tones(desk.getExportState()), ["done", "done", "done", "ready"]);
  assert.deepEqual([journey.next, journey.steps[2].status, journey.steps[3].status], ["seal", "5 / 5 on file", "Ready to seal"]);

  const preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, true, "the journey and the preview agree");
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
  assert.equal(receipt.ok, true);
  journey = ClearanceJourney.steps(desk.getExportState());
  assert.deepEqual(tones(desk.getExportState()), ["done", "done", "done", "sealed"]);
  assert.deepEqual([journey.next, journey.steps[3].status, journey.steps[3].ref], ["seal", "Sealed", receipt.filingId]);
});

test("a cargo change after the quote marks it stale and locks the seal; no cargo starts at step 1", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  assert.equal(readyToSeal(desk).ready, true);
  desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 320 }] });
  let journey = ClearanceJourney.steps(desk.getExportState());
  assert.deepEqual(tones(desk.getExportState()), ["done", "warn", "done", "locked"]);
  assert.deepEqual([journey.next, journey.steps[1].status], ["freight", "Stale quote"]);
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 0 }, { sku: "TUNA-LOIN-YF", quantity: 0 }] });
  journey = ClearanceJourney.steps(desk.getExportState());
  assert.deepEqual([journey.next, journey.steps[0].done, journey.steps[0].status], ["cargo", false, "No cargo yet"]);
});

test("voyage schedule: cutoff, sailing, transit, congestion buffer and availability", () => {
  const quote = FreightEngine.quote({ originPort: "VNCLI", destinationPort: "NLRTM", mode: "OCEAN", cargoClass: "frozen", grossKg: 19890, volumeM3: 51.9 }, FIXED_NOW);
  // Tuesday 2026-03-10: AE7 cuts off Friday 13th, sails 15th, 30 days at sea, 4 days buffer.
  assert.deepEqual(FreightEngine.voyage(quote), {
    originPort: "VNCLI", destinationPort: "NLRTM", mode: "FCL", carrierCode: "MXL", service: "AE7",
    cutoffDate: "2026-03-13", departureDate: "2026-03-15", transitDays: 30, arrivalDate: "2026-04-14",
    bufferDays: 4, availableDate: "2026-04-18",
    load: { equipment: "40RF", containers: 1, cubePct: 88, usableM3: 58.9, payloadPct: 75, maxPayloadKg: 26500 },
  });
  const air = FreightEngine.voyage(FreightEngine.quote({ originPort: "SGN", destinationPort: "AMS", mode: "AIR", cargoClass: "chilled", grossKg: 120, volumeM3: 1.2 }, FIXED_NOW));
  assert.deepEqual([air.service, air.carrierCode, air.departureDate, air.availableDate, air.load], ["daily freighter", "LAC", "2026-03-11", "2026-03-14", null]);
});
