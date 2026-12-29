// The sly_data firewall, the irreversible seal's guards, and the ECDSA P-256 certificate.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { App, ClearanceDesk, ConfidentialVault } from "../site/app.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { SandboxReplay } from "../site/sandbox-replay.js";
import { CustomsSeal } from "../site/seal.js";
import { registerActions } from "../site/site-actions.js";
import { registerActions as registerBridge } from "../site/bridge/bridge-actions.js";
import { SITE_BASE, fixedClock, flatten, quoteFor, readJson, readyToSeal, registryWith, runAction } from "./helpers.mjs";

const SCOPE = { base: SITE_BASE, network: "portdesk" };

/**
 * Every private value in the vault, as text a leak would contain.
 */
function secrets(vault) {
  const values = [vault.values.taxId];
  for (const cents of Object.values(vault.values.unitCostCents)) {
    values.push(String(cents), (cents / 100).toFixed(2));
  }
  return values;
}

test("no action result the model reads contains the tax ID or any wholesale cost", async () => {
  // A distinctive tax ID and costs, set the way the page's ledger form sets them.
  App.page.startNewFiling();
  App.page.updateVault({ taxId: "VN-TAX-0399517", minMarginPct: 12.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } });
  const registry = await registryWith(registerActions, SCOPE);
  const forbidden = ["VN-TAX-0399517", "73.17", "158.41", "12.5%"];
  const receipts = [];
  receipts.push(await runAction(registry, SCOPE, "get_export_state"));
  receipts.push(await runAction(registry, SCOPE, "classify_and_calculate_duties", { sku: "SHRIMP-1620", destination: "EU" }));
  receipts.push(await runAction(registry, SCOPE, "add_or_update_cargo", { freightQuoteToken: quoteFor(App.page, "OCEAN", new Date()).quoteToken }));
  for (const doc of App.page.documents()) {
    App.page.attestDocument(doc.id, true);
  }
  const preview = await runAction(registry, SCOPE, "preview_clearance_filing");
  receipts.push(preview);
  receipts.push(await runAction(registry, SCOPE, "seal_customs_filing", { expectedVersion: preview.result.version, expectedTotalPayableUsd: preview.result.totalPayableUsd, declarantName: "Nguyen Thi Lan" }));
  for (const receipt of receipts) {
    assert.equal(receipt.status, "succeeded", JSON.stringify(receipt));
    assert.equal(receipt.result.sly_data, undefined, "the runtime takes sly_data out of what the model reads");
    // Hashes and signatures are random hex and base64, so leave them out of the scan.
    const { manifestDigest, signature, ...rest } = receipt.result;
    const text = JSON.stringify(rest);
    for (const value of forbidden) {
      assert.ok(!text.includes(value), `${value} leaked into a result: ${text.slice(0, 200)}`);
    }
  }
  // The private parts travel only as the declared sly_data keys, for the visitor's note.
  assert.deepEqual(Object.keys(preview.slyData), ["private_margin_check"]);
  assert.deepEqual(Object.keys(receipts[4].slyData), ["private_seal_ledger"]);
  assert.match(receipts[4].slyData.private_seal_ledger, /VN-TAX-0399517/);
  assert.equal(preview.result.marginGuardrail, "pass");
  App.page.startNewFiling();
});

test("the HarborQuote request carries only lane, mode, class, weight and volume", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const request = desk.freightRequest("OCEAN");
  assert.deepEqual(Object.keys(request.args).sort(), ["cargoClass", "destinationPort", "grossKg", "mode", "originPort", "volumeM3"]);
  assert.ok(request.requestText.length < 140, "fits the consent card");
  const sent = flatten(request).join(" ");
  for (const value of secrets(desk.vault)) {
    assert.ok(!sent.includes(value), `${value} would be sent to HarborQuote`);
  }
  assert.ok(!sent.includes("98.00") && !sent.includes("Lotus Bay"), "no prices or exporter name");
});

test("the network keeps private context away from partners and shows it only to the visitor", async () => {
  const config = await readJson("site/portdesk.network.json");
  const front = config.tools.find(agent => agent.name === "portdesk_desk");
  assert.equal(front.allow.to_downstream, undefined, "no sly_data is passed to HarborQuote");
  assert.deepEqual(front.allow.to_upstream.sly_data, ["private_margin_check", "private_seal_ledger"]);
  // The shared bridge imports the tariff engine only: no filing, no vault.
  const bridge = await registryWith(registerBridge, SCOPE);
  const shared = [...bridge.entries.values()];
  assert.deepEqual(shared.map(e => [e.name, e.effect, e.callerOrigins]), [["classify_and_calculate_duties", "read", ["*"]]]);
  const receipt = await runAction(bridge, SCOPE, "classify_and_calculate_duties", { sku: "LIB-48V-2K", destination: "US" });
  assert.equal(receipt.result.appliedRate, "3.4%");
});

test("the vault keeps values in browser storage and refuses bad input without changing anything", () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const vault = new ConfidentialVault(storage);
  assert.equal(vault.update({ taxId: "0312999888", minMarginPct: 15 }).ok, true);
  assert.equal(new ConfidentialVault(storage).values.taxId, "0312999888", "kept across page loads");
  assert.equal(vault.maskedTaxId(), "•••••••888");
  const before = structuredClone(vault.values);
  assert.equal(vault.update({ taxId: "x", minMarginPct: 20 }).ok, false);
  assert.equal(vault.update({ minMarginPct: 95 }).ok, false);
  assert.equal(vault.update({ unitCosts: { "NOT-A-SKU": 1 } }).ok, false);
  assert.deepEqual(vault.values, before);
});

test("seal refuses a stale version, older and newer, and changes nothing", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const preview = readyToSeal(desk);
  assert.equal(preview.ready, true, preview.reason);
  const before = desk.getExportState();
  for (const version of [preview.version - 1, preview.version + 1]) {
    const result = await desk.sealCustomsFiling({ expectedVersion: version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
    assert.equal(result.ok, false);
    assert.equal(result.field, "expectedVersion");
  }
  assert.deepEqual(desk.getExportState(), before);
  assert.equal(desk.sealed, null);
});

test("seal refuses a changed total, a missing name, missing documents and an unaccepted margin warning", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  let preview = readyToSeal(desk);
  const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "  Nguyen   Thi Lan " };
  assert.equal((await desk.sealCustomsFiling({ ...args, expectedTotalPayableUsd: preview.totalPayableUsd + 0.01 })).field, "expectedTotalPayableUsd");
  assert.equal((await desk.sealCustomsFiling({ ...args, declarantName: " " })).field, "declarantName");
  desk.attestDocument("invoice", false);
  preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, false);
  assert.match(preview.reason, /Commercial invoice/);
  assert.equal((await desk.sealCustomsFiling({ ...args, expectedVersion: preview.version })).field, "filing");
  desk.attestDocument("invoice", true);
  // Raise the private floor above the margin: the check says only "warn".
  desk.updateVault({ minMarginPct: 60 });
  preview = desk.previewClearanceFiling();
  assert.equal(preview.marginGuardrail, "warn");
  assert.ok(!JSON.stringify({ ...preview, sly_data: undefined }).includes("60%"));
  const warned = await desk.sealCustomsFiling({ ...args, expectedVersion: preview.version });
  assert.equal(warned.field, "acknowledgeMarginWarning");
  assert.equal(desk.sealed, null);
  const sealed = await desk.sealCustomsFiling({ ...args, expectedVersion: preview.version, acknowledgeMarginWarning: true });
  assert.equal(sealed.ok, true);
  assert.equal(desk.sealed.manifest.declarant, "Nguyen Thi Lan", "the name is trimmed");
});

test("seal without a freight quote is refused by the preview", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, false);
  assert.match(preview.reason, /No freight quote/);
});

test("ECDSA P-256 certificate verifies, and any change to the manifest or signature fails", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle: webcrypto.subtle });
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Tran Van Minh" });
  assert.equal(receipt.ok, true);
  assert.match(receipt.filingId, /^PD-\d{8}-[0-9A-F]{6}$/);
  assert.equal((await desk.verifySeal()).valid, true);
  const { certificate, manifest } = desk.sealed;
  assert.equal(certificate.algorithm, "ECDSA-P256-SHA256");
  assert.equal(certificate.publicKey.crv, "P-256");
  assert.equal(desk.signingKey.privateKey.extractable, false, "the private key cannot leave Web Crypto");
  const edited = structuredClone(manifest);
  edited.totals.totalPayableCents += 1;
  assert.equal((await CustomsSeal.verify(certificate, edited, webcrypto.subtle)).valid, false);
  const forged = { ...certificate, signature: certificate.signature.replace(/^./, c => (c === "A" ? "B" : "A")) };
  assert.equal((await CustomsSeal.verify(forged, manifest, webcrypto.subtle)).valid, false);
  const otherKey = await CustomsSeal.createKey(webcrypto.subtle);
  const swapped = { ...certificate, publicKey: otherKey.publicJwk };
  assert.equal((await CustomsSeal.verify(swapped, manifest, webcrypto.subtle)).valid, false);
  // The tax ID is committed, not disclosed.
  assert.ok(!JSON.stringify(manifest).includes(desk.vault.values.taxId));
  assert.match(manifest.exporterTaxIdCommitment, /^[0-9a-f]{64}$/);
});

test("a sealed filing refuses cargo changes and attestations", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const preview = readyToSeal(desk);
  await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
  const before = desk.getExportState();
  assert.equal(desk.addOrUpdateCargo({ incoterm: "DDP" }).ok, false);
  assert.equal(desk.attestDocument("invoice", false).ok, false);
  assert.deepEqual(desk.getExportState(), before);
  assert.equal(desk.startNewFiling().ok, true);
  assert.equal(desk.getExportState().status, "draft");
});

/**
 * Web Crypto whose key generation waits until released, so a test can act while the desk
 * is between the visitor's confirmation and the signature.
 */
function heldKeyGeneration() {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const subtle = Object.fromEntries(["generateKey", "exportKey", "importKey", "sign", "verify"].map(name => [name, webcrypto.subtle[name].bind(webcrypto.subtle)]));
  const generate = subtle.generateKey;
  subtle.generateKey = async (...args) => {
    await held;
    return generate(...args);
  };
  return { subtle, release };
}

test("a change attempted while the first signing key is made cannot alter what is signed", async () => {
  const { subtle, release } = heldKeyGeneration();
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  const preview = readyToSeal(desk);
  assert.equal(preview.incoterm, "CIF");
  const ddpCents = CustomsEngine.compute({ ...desk.filing, incoterm: "DDP" }).totalPayableCents;
  const version = desk.version;
  const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" };
  const pending = desk.sealCustomsFiling(args);
  assert.equal(desk.sealing, true, "the key is still being made");
  const busy = { ok: false, reason: "Filing is currently being sealed.", field: "status" };
  assert.deepEqual(desk.addOrUpdateCargo({ incoterm: "DDP" }), busy);
  assert.deepEqual(desk.attestDocument("invoice", false), busy);
  assert.deepEqual(desk.updateVault({ taxId: "VN-OTHER-01" }), busy);
  assert.deepEqual(desk.startNewFiling(), busy);
  assert.deepEqual(desk.loadCorridor("tight-margin"), busy);
  assert.equal((await desk.sealCustomsFiling(args)).reason, "Filing is currently being sealed.");
  assert.deepEqual([desk.version, desk.filing.incoterm], [version, "CIF"]);
  // Code that skips the guarded methods, or edits the caller's arguments, changes nothing
  // that the seal already read.
  desk.filing.incoterm = "DDP";
  args.expectedTotalPayableUsd = ddpCents / 100;
  release();
  const receipt = await pending;
  assert.equal(receipt.ok, true, receipt.reason);
  const { manifest } = desk.sealed;
  assert.equal(manifest.incoterm, "CIF");
  assert.equal(manifest.totals.totalPayableCents, Math.round(preview.totalPayableUsd * 100));
  assert.notEqual(manifest.totals.totalPayableCents, ddpCents);
  assert.equal(receipt.totalPayable, preview.totalPayable);
  assert.equal((await desk.verifySeal()).valid, true);
  assert.equal(desk.sealing, false);
});

test("a filing version that moves while the seal is signed commits no seal", async () => {
  const { subtle, release } = heldKeyGeneration();
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  const preview = readyToSeal(desk);
  const pending = desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
  desk.changed(); // A change that got past the lock.
  release();
  const receipt = await pending;
  assert.deepEqual([receipt.ok, receipt.field], [false, "expectedVersion"]);
  assert.equal(desk.sealed, null);
  assert.equal(desk.sealing, false);
});

test("the replay labels its document ticks as a demo operator sign-off", () => {
  const step = SandboxReplay.SCRIPT.find(entry => entry.page);
  assert.deepEqual([step.agent, step.tool], ["demo operator", "Demo operator sign-off (physical docs confirmed)"]);
});

test("add_or_update_cargo checks every line before changing any", () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const before = desk.getExportState();
  const mixed = desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 10 }, { sku: "MANGO-CATCHU", quantity: 10 }] });
  assert.equal(mixed.ok, false);
  assert.equal(desk.addOrUpdateCargo({ lines: [{ sku: "TUNA-LOIN-YF", quantity: 1 }, { sku: "TUNA-LOIN-YF", quantity: 2 }] }).ok, false);
  assert.deepEqual(desk.getExportState(), before);
  const ok = desk.addOrUpdateCargo({ lines: [{ sku: "SHRIMP-1620", quantity: 0 }, { sku: "TUNA-LOIN-YF", quantity: 100000 }], destination: "JP", incoterm: "DDP" });
  assert.equal(ok.ok, true);
  assert.equal(ok.version, before.version + 1);
  assert.deepEqual(ok.state.lines.map(line => [line.sku, line.quantity]), [["TUNA-LOIN-YF", 100000]]);
  assert.equal(ok.state.destinationPort, "JPTYO (Tokyo)");
  assert.ok(ok.state.documents.some(doc => doc.id === "mhlw-notice"));
});
