// The seal tamper test: a $1 change to the freight total in a copy of a real certificate
// bundle fails the SHA-256 commitment check, and the untouched bundle verifies again.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { SealTamper } from "../site/seal-tamper.js";
import { exportCertificateBundle } from "../site/seal.js";
import { fixedClock, readyToSeal } from "./helpers.mjs";

const subtle = webcrypto.subtle;

async function sealedBundle() {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan" });
  assert.equal(receipt.ok, true, receipt.reason);
  return { desk, bundle: await exportCertificateBundle(desk.sealed, subtle) };
}

test("simulate tamper adds exactly $1 to the freight total, in a copy", async () => {
  const { desk, bundle } = await sealedBundle();
  const original = structuredClone(bundle);
  const sealed = structuredClone(desk.sealed);
  const { bundle: forged, change } = SealTamper.tamper(bundle);
  const quoted = desk.filing.freightQuote.totalCents;
  assert.equal(SealTamper.freightCents(bundle.manifest), quoted);
  assert.equal(SealTamper.freightCents(forged.manifest), quoted + 100);
  assert.deepEqual(change, { field: "manifest.freightQuoteToken", before: CustomsEngine.usd(quoted), after: CustomsEngine.usd(quoted + 100) });
  assert.equal(change.before, "$6,590.00");
  assert.equal(change.after, "$6,591.00");
  // Nothing but the freight quote differs, and neither the bundle nor the seal was touched.
  assert.deepEqual({ ...forged, manifest: { ...forged.manifest, freightQuoteToken: bundle.manifest.freightQuoteToken } }, original);
  assert.deepEqual(bundle, original);
  assert.deepEqual(desk.sealed, sealed);
  assert.equal((await desk.verifySeal()).valid, true);
});

test("Seal Intact flips to rejected with a hash mismatch, and restoring verifies again", async () => {
  const { bundle } = await sealedBundle();
  const intact = await SealTamper.check(bundle, subtle);
  assert.deepEqual([intact.intact, intact.code, intact.differing], [true, "verified", 0]);
  assert.equal(intact.recomputed, intact.committed);
  const forged = await SealTamper.check(SealTamper.tamper(bundle).bundle, subtle);
  assert.deepEqual([forged.intact, forged.code], [false, "digest-mismatch"]);
  assert.equal(forged.committed, intact.committed, "the certificate still commits to the original digest");
  assert.match(forged.recomputed, /^[0-9a-f]{64}$/);
  assert.notEqual(forged.recomputed, forged.committed);
  assert.equal(forged.differing, [...forged.recomputed].filter((char, index) => char !== forged.committed[index]).length);
  assert.ok(forged.differing > 32, `SHA-256 should change most characters, not ${forged.differing}`);
  assert.match(forged.reason, /Digest tampered/);
  // Restore is the original bundle, verified again.
  assert.deepEqual(await SealTamper.check(bundle, subtle), intact);
});

test("the tamper test works on a certificate loaded from file text", async () => {
  const { bundle } = await sealedBundle();
  const loaded = JSON.parse(`${JSON.stringify(bundle, null, 2)}\n`);
  assert.equal((await SealTamper.check(loaded, subtle)).intact, true);
  assert.equal((await SealTamper.check(SealTamper.tamper(loaded).bundle, subtle)).code, "digest-mismatch");
});

test("a manifest with no freight quote has nothing to tamper with", async () => {
  const { bundle } = await sealedBundle();
  const unpriced = bundle.manifest.freightQuoteToken.replace(".585000.", ".lots.");
  for (const token of [undefined, "", "HQ1.short", "not a token", unpriced]) {
    const manifest = { ...bundle.manifest, freightQuoteToken: token };
    assert.equal(SealTamper.freightCents(manifest), null);
    assert.throws(() => SealTamper.tamper({ ...bundle, manifest }), /no freight quote/);
  }
});
