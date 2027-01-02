// sly-guard: every bridge message is rebuilt from public allowlists before postMessage.
// The guard is tested on its own, installed on a client, and end to end through Test Leak
// Guard, where the runtime's ActionBridgeClient calls HarborQuote's real bridge actions.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { App, ClearanceDesk } from "../site/app.js";
import { SlyGuard } from "../site/sly-guard.js";
import { CrossOriginWire, LeakProbe, WireAudit } from "../site/wire.js";
import { fixedClock, readyToSeal, standInBridge } from "./helpers.mjs";

const PRIVATE = { taxId: "VN-TAX-0399517", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };
const CANARY = "c0ffee00c0ffee00c0ffee00c0ffee00";
const SHIPMENT = { originPort: "VNCLI", destinationPort: "NLRTM", mode: "OCEAN", cargoClass: "frozen", grossKg: 19890, volumeM3: 51.9, equipment: "40RF" };

/**
 * A desk with distinctive private values, guarded for the length of a test.
 */
function guardedDesk(t) {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  SlyGuard.protect(desk);
  t.after(() => SlyGuard.protect(App.page));
  return desk;
}

async function seal(desk) {
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan", acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, true, receipt.reason);
}

// No private value of the desk may be readable anywhere in the text.
function assertClean(text, desk) {
  for (const value of [PRIVATE.taxId, "0399517", "73.17", "158.41", ...(desk.sealed ? [desk.sealed.commitmentNonce] : [])]) {
    assert.ok(!text.includes(value), `${value} is in ${text.slice(0, 300)}`);
  }
}

test("sanitize keeps the public allowlist and strips every private name, however it is written", t => {
  const desk = guardedDesk(t);
  const ledger = SlyGuard.ledger(desk);
  const poisoned = {
    ...SHIPMENT, hsCodes: ["0306.17", "0304.87"],
    EXPORTER_TAX_ID: "x", "margin-floor-usd": 1, commitmentNonce: "x", unitCostCents: {}, salt: "x", mst: "x",
    Wholesale_Costs: [1], sly_data: { private_margin_check: "warn" }, note: "hello",
  };
  const { args, stripped } = SlyGuard.sanitize("quote_voyage", poisoned, ledger);
  assert.deepEqual(args, { ...SHIPMENT, hsCodes: ["0306.17", "0304.87"] });
  assert.deepEqual(stripped.map(item => [item.path, item.field, item.reason]), [
    ["args.EXPORTER_TAX_ID", "exporterTaxId", "private key"],
    ["args.margin-floor-usd", "marginFloorUsd", "private key"],
    ["args.commitmentNonce", "commitmentNonce", "private key"],
    ["args.unitCostCents", "unitCostCents", "private key"],
    ["args.salt", "commitmentNonce", "private key"],
    ["args.mst", "exporterTaxId", "private key"],
    ["args.Wholesale_Costs", "unitCostCents", "private key"],
    ["args.sly_data", "sly_data", "private key"],
    ["args.note", null, "not on the allowlist"],
  ]);
  // compare_incoterms has no HS codes on its list, so it does not get them.
  assert.deepEqual(SlyGuard.sanitize("compare_incoterms", { ...SHIPMENT, hsCodes: ["0306.17"] }, ledger).args, SHIPMENT);
});

test("private values are removed at any depth and under any name, even inside an allowed argument", async t => {
  const desk = guardedDesk(t);
  await seal(desk);
  const nonce = desk.sealed.commitmentNonce;
  const ledger = SlyGuard.ledger(desk);
  const floorUsd = ledger.find(secret => secret.key === "marginFloorUsd").numbers[1];
  const poisoned = {
    ...SHIPMENT,
    originPort: PRIVATE.taxId,
    memo: { lines: [{ ref: "vntax0399517" }] },
    price: 73.17,
    text: "cost 158.41 a carton",
    budget: floorUsd,
    ref: nonce.toUpperCase(),
    [nonce]: 1,
    hsCodes: ["0306.17", nonce],
    toString: PRIVATE.taxId,
  };
  const { args, stripped } = SlyGuard.sanitize("quote_voyage", poisoned, ledger);
  const { originPort, ...rest } = SHIPMENT;
  assert.deepEqual(args, rest, "the poisoned port and HS list are dropped whole");
  assert.deepEqual([...new Set(stripped.map(item => item.field))].sort(), ["commitmentNonce", "exporterTaxId", "marginFloorUsd", "unitCostCents"]);
  assert.ok(stripped.some(item => item.path === "args.memo.lines[0].ref"), "found at depth");
  // A member named after a private value is reported without repeating the value.
  assert.ok(stripped.some(item => item.path === "args.•••" && item.field === "commitmentNonce"));
  assertClean(JSON.stringify({ args, stripped }), desk);
  // toJSON is applied before the check, as serialization would apply it.
  const sneaky = { ...SHIPMENT, grossKg: { toJSON: () => PRIVATE.taxId } };
  const checked = SlyGuard.sanitize("quote_voyage", sneaky, ledger);
  assert.equal(checked.args.grossKg, undefined);
  assert.equal(checked.stripped[0].field, "exporterTaxId");
});

test("FX and tariff reads forward only public arguments and strip private quote values", t => {
  const ledger = SlyGuard.ledger(guardedDesk(t));
  const pair = { from: "USD", to: "EUR" };
  for (const [name, args] of Object.entries({
    get_desk_state: {},
    get_midmarket_rate: pair,
    audit_transfer_quote: { ...pair, sendAmount: 1000, receiveAmount: 900, statedFee: 5 },
    get_schedule_state: {},
    lookup_hs_schedule: { hs6: "8507.60", importMarket: "US" },
    check_fta_rule: { hs6: "8516.71", corridorId: "MX-US-USMCA" },
  })) {
    const { payload } = SlyGuard.frame("execute", { name, args: { ...args, ...PRIVATE }, slyData: PRIVATE }, ledger);
    assert.deepEqual(payload, { name, args, slyData: {} });
  }
  const hidden = { ...pair, sendAmount: 73.17, receiveAmount: 158.41, statedFee: -1, providerName: PRIVATE.taxId };
  assert.deepEqual(SlyGuard.sanitize("audit_transfer_quote", hidden, ledger).args, pair);
  assert.deepEqual(SlyGuard.sanitize("check_fta_rule", { hs6: PRIVATE.taxId, corridorId: "unknown" }, ledger).args, {});
  assert.throws(() => SlyGuard.sanitize("register_ruling_request", {}, ledger), /no public allowlist/);
});

test("each argument must have its public form", t => {
  const desk = guardedDesk(t);
  const wrong = { originPort: "Cat Lai", destinationPort: "nlrtm", mode: "SEA", cargoClass: "secret", grossKg: "19890", volumeM3: 9000, equipment: "45HC", hsCodes: ["03061"] };
  const { args, stripped } = SlyGuard.sanitize("quote_voyage", wrong, SlyGuard.ledger(desk));
  assert.deepEqual(args, {});
  assert.deepEqual(stripped.map(item => item.reason), Array(8).fill("not a public value"));
});

test("a weight or HS code that equals a private amount passes, and an amount inside a longer number is not one", t => {
  const desk = guardedDesk(t);
  // $198.90 is 19,890 cents, the gross weight; $4.87 sits inside HS 0304.87.
  desk.updateVault({ unitCosts: { "SHRIMP-1620": 198.9, "TUNA-LOIN-YF": 4.87 } });
  const args = { ...SHIPMENT, hsCodes: ["0306.17", "0304.87"] };
  assert.deepEqual(SlyGuard.sanitize("quote_voyage", args, SlyGuard.ledger(desk)), { args, stripped: [] });
});

test("only catalog and execute messages may leave, and only for actions on the allowlist", t => {
  const desk = guardedDesk(t);
  const ledger = SlyGuard.ledger(desk);
  assert.throws(() => SlyGuard.frame("connect", {}, ledger), /only catalog and execute/);
  assert.throws(() => SlyGuard.frame("execute", { name: "seal_customs_filing", args: {} }, ledger), /no public allowlist/);
  assert.throws(() => SlyGuard.frame("execute", { name: "toString", args: {} }, ledger), /no public allowlist/);
  assert.throws(() => SlyGuard.sanitize(PRIVATE.taxId, {}, ledger), error => !error.message.includes(PRIVATE.taxId));
  assert.deepEqual(SlyGuard.frame("catalog", { since: PRIVATE.taxId }, ledger).payload, {});
});

test("a message keeps only its protocol members, with slyData empty and a safe request ID", t => {
  const desk = guardedDesk(t);
  const ledger = SlyGuard.ledger(desk);
  const payload = { name: "quote_voyage", args: SHIPMENT, requestId: `wire:${PRIVATE.taxId}`, slyData: { private_margin_check: "warn" }, debug: true, id: 99 };
  const { payload: clean, report } = SlyGuard.frame("execute", payload, ledger, 7);
  assert.deepEqual(clean, { name: "quote_voyage", args: SHIPMENT, requestId: "sly-guard:7", slyData: {} });
  assert.deepEqual(report.stripped.map(item => item.path), ["message.requestId", "slyData.private_margin_check", "message.debug", "message.id"]);
  assert.deepEqual(report.privateFields, ["exporterTaxId", "sly_data"]);
  assert.deepEqual(SlyGuard.frame("execute", { name: "check_port_congestion" }, ledger).payload, { name: "check_port_congestion", args: {} });
});

test("install guards a client once: only the rebuilt message is posted, and a refused call posts nothing", async t => {
  guardedDesk(t);
  const posted = [];
  const reports = [];
  class Client {
    seq = 0;
    async request(type, payload) {
      this.seq += 1;
      posted.push({ type, ...payload });
    }
  }
  SlyGuard.install(Client);
  const once = Client.prototype.request;
  SlyGuard.install(Client);
  assert.equal(Client.prototype.request, once);
  const client = new Client();
  client.onGuard = report => reports.push(report);
  await client.request("execute", { name: "quote_freight_shipment", args: { ...SHIPMENT, exporterTaxId: PRIVATE.taxId }, requestId: "r:1" });
  await assert.rejects(client.request("execute", { name: "book_space", args: {} }), /nothing was sent/);
  assert.deepEqual(posted, [{ type: "execute", name: "quote_freight_shipment", args: SHIPMENT, requestId: "r:1" }]);
  assert.deepEqual(reports.map(report => report.privateFields), [["exporterTaxId"]]);
});

test("Test Leak Guard strips the four private fields, posts the clean quote and HarborQuote answers it", async t => {
  const desk = guardedDesk(t);
  const bridge = await standInBridge(t);
  const probe = await LeakProbe.run({ desk, bridgeUrl: bridge.url, canary: CANARY });
  assert.deepEqual([probe.ok, probe.safe, probe.posted, probe.canary], [true, true, true, true]);
  assert.deepEqual(probe.privateFields, ["exporterTaxId", "marginFloorUsd", "commitmentNonce", "unitCostCents"]);
  assert.deepEqual(probe.attempted.filter(argument => argument.blocked).map(argument => argument.field), probe.privateFields);
  assert.ok(probe.attempted.every(argument => argument.blocked === argument.private));
  assert.deepEqual([probe.audit.privateBytes, probe.audit.leaks, probe.audit.messages], [0, [], 2]);
  assert.ok(probe.attemptedBytes > 0 && probe.audit.bytes > 0);
  const [exchange] = probe.report.exchanges;
  assert.equal(exchange.status, "ok", exchange.reason);
  assert.match(exchange.received.value.quoteToken, /^HQ1\./);
  assert.deepEqual(bridge.received.map(message => message.type), ["catalog", "execute"]);
  assert.deepEqual(bridge.received[1], probe.payload, "the payload shown is what the bridge received");
  assert.deepEqual(Object.keys(probe.payload.args).sort(), [...Object.keys(SHIPMENT), "hsCodes"].sort());
  assert.ok(!JSON.stringify(bridge.received).includes(CANARY));
  // Nothing the panel renders holds a private value: the private arguments are masked.
  assertClean(JSON.stringify(probe), desk);
  assert.ok(!JSON.stringify(probe).includes(CANARY));
});

test("after sealing, Test Leak Guard attaches the real commitment nonce and strips it", async t => {
  const desk = guardedDesk(t);
  await seal(desk);
  const bridge = await standInBridge(t);
  const probe = await LeakProbe.run({ desk, bridgeUrl: bridge.url });
  assert.equal(probe.canary, false);
  assert.equal(probe.posted, true);
  assert.equal(probe.privateFields.length, 4);
  assert.equal(probe.audit.privateBytes, 0);
  assertClean(JSON.stringify([bridge.received, probe]), desk);
});

test("with no bridge, or an unshared read, nothing private or public is claimed to have been posted", async t => {
  const desk = guardedDesk(t);
  const offline = await LeakProbe.run({ desk, bridgeUrl: null, canary: CANARY });
  assert.deepEqual([offline.posted, offline.audit.messages, offline.privateFields.length], [false, 0, 4]);
  assert.deepEqual(Object.keys(offline.payload.args).sort(), [...Object.keys(SHIPMENT), "hsCodes"].sort());
  const bridge = await standInBridge(t, { hidden: ["quote_voyage"] });
  const unshared = await LeakProbe.run({ desk, bridgeUrl: bridge.url });
  assert.deepEqual([unshared.posted, unshared.report.exchanges[0].status], [false, "not-shared"]);
  assert.deepEqual(bridge.received.map(message => message.type), ["catalog"]);
  desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 0 }, { sku: "TUNA-LOIN-YF", quantity: 0 }] });
  assert.equal((await LeakProbe.run({ desk, bridgeUrl: bridge.url })).ok, false);
});

test("the wire audit, apart from the guard, also finds a reformatted identifier", t => {
  const desk = guardedDesk(t);
  const message = { id: 1, type: "execute", ...CrossOriginWire.calls(desk).calls[0] };
  const audit = WireAudit.scan([{ ...message, note: "vn tax 0399517" }], WireAudit.ledger(desk));
  assert.deepEqual(audit.leaks.map(leak => [leak.what, leak.path]), [["exporterTaxId", "sent[0].note"]]);
  // A tax ID made only of dashes is matched as written, not as an empty string.
  desk.updateVault({ taxId: "------" });
  assert.deepEqual(WireAudit.scan([message], WireAudit.ledger(desk)).leaks, []);
});
