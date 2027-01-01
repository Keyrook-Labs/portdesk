import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { ComplianceReview } from "../site/approval.js";
import { ClearanceAudit } from "../site/clearance-audit.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { CustomsSeal } from "../site/seal.js";
import { SlyGuard } from "../site/sly-guard.js";
import { fixedClock, quoteFor, readyToSeal } from "./helpers.mjs";

const PRIVATE = { taxId: "SYNTHETIC-PD-94271", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };
const REASON = ComplianceReview.HOLD_REASONS[0];
const DECLARANT = "Demo Declarant";

function filing(subtle = webcrypto.subtle) {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  const { version, totalPayableUsd } = readyToSeal(desk);
  return { desk, args: { expectedVersion: version, expectedTotalPayableUsd: totalPayableUsd, declarantName: DECLARANT, acknowledgeMarginWarning: true } };
}

async function bundleAndAudit(desk) {
  const bundle = await CustomsSeal.exportBundle(desk.sealed);
  const audit = await ClearanceAudit.build({ bundle, desk });
  assert.equal(audit.ok, true, audit.reason);
  return { bundle, markdown: audit.markdown };
}

function assertBlind(desk, value) {
  const copy = JSON.stringify(value);
  const ledger = SlyGuard.ledger(desk);
  for (const entry of ledger) {
    for (const secret of entry.strings) {
      assert.ok(!(entry.money ? SlyGuard.holdsAmount(copy, secret) : SlyGuard.holdsId(copy, secret)), entry.key);
    }
  }
  assert.deepEqual(CustomsSeal.privateKeysIn(value), []);
}

test("an air quote keeps its airport pair through confirmation, countersigning and offline audit", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  const quote = quoteFor(desk, "AIR");
  assert.equal(desk.addOrUpdateCargo({ freightQuoteToken: quote.quoteToken }).ok, true);
  assert.equal(desk.activeCorridor(), null, "the Rotterdam ocean preset no longer describes this route");
  for (const doc of desk.documents()) desk.attestDocument(doc.id, true);
  const preview = desk.previewClearanceFiling();
  assert.equal(preview.ready, true);
  assert.match(preview.destination, /via AMS/);
  assert.match(desk.getExportState().harborquoteRequest, /air SGN to AMS/);
  assert.match(CustomsEngine.stressMemo(desk.filing), /SGN -> AMS/);
  const args = { expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: DECLARANT, acknowledgeMarginWarning: true };
  assert.equal(desk.submitForApproval(args).ok, true);
  const view = ComplianceReview.project(desk);
  assert.equal(view.corridor, "SGN → AMS");
  assert.match(view.destination, /Amsterdam Schiphol/);
  assert.equal((await desk.approveFiling()).ok, true);
  const { bundle, markdown } = await bundleAndAudit(desk);
  assert.deepEqual(bundle.manifest.lane, { origin: "SGN", destination: "AMS", country: "EU" });
  assert.match(markdown, /Corridor \| SGN → AMS \(Amsterdam Schiphol\)/);
  assert.doesNotMatch(markdown, /NLRTM|VNCLI|Rotterdam/);
  assert.doesNotMatch(markdown, /route differs/);
  desk.startNewFiling();
  assert.equal(ComplianceReview.project(desk).corridor, "VNCLI → NLRTM");
});

test("blind approver sees customs facts without reading the vault", () => {
  const { desk, args } = filing();
  assert.equal(ComplianceReview.stage(desk), "awaiting");
  assert.equal(desk.submitForApproval(args).ok, true);
  const vault = desk.vault;
  Object.defineProperty(desk, "vault", { configurable: true, get() { assert.fail("projection read the vault"); } });
  const view = ComplianceReview.project(desk);
  Object.defineProperty(desk, "vault", { configurable: true, writable: true, value: vault });
  assert.equal(view.stage, "submitted");
  assert.equal(view.declarant, DECLARANT);
  assert.equal(view.corridor, "VNCLI → NLRTM");
  assert.ok(view.lines.length > 0 && view.quote && view.documents.every(doc => doc.onFile));
  assert.deepEqual(Object.keys(view.quote).sort(), ["carrier", "equipment", "problems", "provenance", "quoteId", "status", "total", "transitDays", "validUntil"]);
  assertBlind(desk, view);
});

test("submission and direct sealing refuse private text in the declarant name", async () => {
  const { desk, args } = filing();
  const floor = SlyGuard.ledger(desk).find(entry => entry.key === "marginFloorUsd").strings[0];
  for (const privateText of ["syn\u200bthetic pd_94271", "73.17", floor]) {
    const contaminated = { ...args, declarantName: `Demo ${privateText}` };
    assert.equal(desk.submitForApproval(contaminated).field, "declarantName");
    assert.equal((await desk.sealCustomsFiling(contaminated)).field, "declarantName");
  }
  assert.equal(desk.review.status, "none");
  assert.equal(desk.sealed, null);
});

test("Countersign & Seal creates two distinct verified signatures and a redacted audit", async () => {
  const { desk, args } = filing();
  assert.equal((await desk.approveFiling()).ok, false);
  assert.equal(desk.submitForApproval(args).ok, true);
  const result = await desk.approveFiling({ note: "Documents reviewed" });
  assert.equal(result.ok, true);
  assert.equal(result.decision, "approved");
  assert.equal(ComplianceReview.stage(desk), "approved");
  const view = ComplianceReview.project(desk);
  assert.match(view.taxIdCommitment, /^[0-9a-f]{64}$/);
  assertBlind(desk, view);
  const { bundle, markdown } = await bundleAndAudit(desk);
  assertBlind(desk, bundle);
  assert.notDeepEqual(bundle.certificate.publicKey, bundle.countersignature.publicKey);
  const verified = await CustomsSeal.verifyBundle(JSON.stringify(bundle));
  assert.equal(verified.valid, true, verified.reason);
  assert.equal(verified.countersignature.manifestDigest, bundle.certificate.manifestDigest);
  assert.match(markdown, /Approved and countersigned/);
  assert.match(markdown, /Documents reviewed/);
  assert.match(markdown, /Approver key fingerprint/);
  assert.equal((await desk.approveFiling()).ok, false);
  assert.equal((await desk.holdFiling({ reason: REASON })).ok, false);
});

test("draft hold and stale submissions require a fresh submission before countersigning", async () => {
  const { desk, args } = filing();
  assert.equal(desk.submitForApproval(args).ok, true);
  assert.equal(desk.attestDocument(desk.documents()[0].id, false).ok, true);
  assert.equal(ComplianceReview.stage(desk), "stale");
  assert.equal((await desk.approveFiling()).field, "expectedVersion");
  assert.equal((await desk.holdFiling({ reason: REASON })).ok, true);
  assert.equal(ComplianceReview.stage(desk), "held");
  const preview = readyToSeal(desk);
  const fresh = { ...args, expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd };
  assert.equal((await desk.sealCustomsFiling(fresh)).field, "complianceReview");
  assert.equal(desk.submitForApproval(fresh).ok, true);
  assert.equal((await desk.approveFiling()).ok, true);
  const { bundle, markdown } = await bundleAndAudit(desk);
  assert.equal(bundle.countersignature.earlierHolds[0].reason, REASON);
  assert.ok(markdown.includes(REASON));
  assert.equal(desk.onHold(), false);
});

test("a hold on an existing seal is signed, exported and preserved when released", async () => {
  const { desk, args } = filing();
  assert.equal((await desk.sealCustomsFiling(args)).ok, true);
  assert.equal((await desk.holdFiling({ reason: PRIVATE.taxId })).ok, false);
  assert.equal((await desk.holdFiling({ reason: REASON })).ok, true);
  assert.equal(ComplianceReview.stage(desk), "held-sealed");
  assert.equal((await desk.holdFiling({ reason: REASON })).ok, false);
  const { bundle, markdown } = await bundleAndAudit(desk);
  assert.equal((await CustomsSeal.verifyBundle(bundle)).valid, true);
  assert.equal(bundle.countersignature.decision, "held");
  assert.match(markdown, /Held for inspection/);
  assert.ok(markdown.includes(REASON));
  assert.equal((await desk.approveFiling()).ok, true);
  assert.equal(desk.sealed.countersignature.earlierHolds[0].reason, REASON);
  assert.equal(desk.onHold(), false);
});

test("changed decisions and countersignatures pasted onto another filing fail verification and export", async () => {
  const first = filing();
  const second = filing();
  for (const { desk, args } of [first, second]) {
    assert.equal(desk.submitForApproval(args).ok, true);
    assert.equal((await desk.approveFiling()).ok, true);
  }
  const { bundle } = await bundleAndAudit(first.desk);
  const other = await CustomsSeal.exportBundle(second.desk.sealed);
  for (const changed of [
    { ...bundle, countersignature: { ...bundle.countersignature, decision: "held" } },
    { ...bundle, countersignature: { ...bundle.countersignature, earlierHolds: [{ reason: REASON, decidedAt: bundle.countersignature.decidedAt }] } },
    { ...bundle, countersignature: other.countersignature },
  ]) {
    assert.equal((await CustomsSeal.verifyBundle(changed)).code, "countersignature-invalid");
    assert.equal((await ClearanceAudit.build({ bundle: changed, desk: first.desk })).ok, false);
  }
});

test("a failed countersignature leaves the submitted draft unsealed and retryable", async t => {
  const subtle = webcrypto.subtle;
  const { desk, args } = filing(subtle);
  assert.equal(desk.submitForApproval(args).ok, true);
  const sign = subtle.sign.bind(subtle);
  let count = 0;
  const spy = t.mock.method(subtle, "sign", async (...args) => {
    if (++count === 2) {
      throw new Error("Synthetic signing failure");
    }
    return sign(...args);
  });
  await assert.rejects(desk.approveFiling(), /Synthetic signing failure/);
  assert.equal(desk.sealed, null);
  assert.equal(desk.version, args.expectedVersion);
  assert.equal(ComplianceReview.stage(desk), "submitted");
  spy.mock.restore();
  assert.equal((await desk.approveFiling()).ok, true);
});
