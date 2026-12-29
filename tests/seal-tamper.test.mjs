// The seal tamper test: a $1 change to the freight total in a copy of a real certificate
// bundle fails the SHA-256 commitment check, and the untouched bundle verifies again.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { CustomsEngine } from "../site/customs-engine.js";
import { Digest } from "../site/digest.js";
import { SealTamper } from "../site/seal-tamper.js";
import { CustomsSeal, exportCertificateBundle } from "../site/seal.js";
import { fixedClock, readyToSeal } from "./helpers.mjs";

const subtle = webcrypto.subtle;

async function sealedBundle() {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyễn Thị Lan" });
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

const privateFields = ["wholesaleCostUsd", "exporterTaxId", "targetMarginPct", "supplierName"];

function assertPublicCopies({ original, tampered }) {
  for (const bundle of [original, tampered]) {
    assert.deepEqual(CustomsSeal.privateKeysIn(bundle), []);
    const json = JSON.stringify(bundle);
    for (const field of privateFields) {
      assert.doesNotMatch(json, new RegExp(`\\b${field}\\b`));
    }
    assert.deepEqual(Object.keys(bundle.certificate.publicKey).sort(), ["crv", "kty", "x", "y"]);
  }
}

test("a first click can sign and check an ephemeral draft without a quote or declarant", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  const filing = structuredClone(desk.filing);
  const version = desk.version;
  let changes = 0;
  desk.subscribe(() => { changes += 1; });
  const drill = await SealTamper.runByteDrill(desk);

  assert.equal(drill.ephemeral, true);
  assert.equal(drill.original.note, "in-tab drill only — filing unchanged");
  assert.equal(drill.original.manifest.freightQuoteToken, null);
  assert.equal(drill.original.manifest.exporterTaxIdCommitment, undefined);
  assert.equal((await CustomsSeal.verifyBundle(drill.original, subtle)).valid, true);
  assert.equal((await CustomsSeal.verifyBundle(drill.tampered, subtle)).code, "digest-mismatch");
  assertPublicCopies(drill);
  assert.deepEqual(desk.filing, filing);
  assert.equal(desk.version, version);
  assert.equal(desk.sealed, null);
  assert.equal(desk.signingKey, null);
  assert.equal(desk.lastPreview, null);
  assert.equal(desk.sealing, false);
  assert.equal(changes, 0);
});

test("a sealed filing changes by exactly one UTF-8 byte in the copy and both Web Crypto checks reject it", async () => {
  const { desk, bundle } = await sealedBundle();
  assert.match(bundle.manifest.declarant, /[^\x00-\x7f]/u, "fixture exercises UTF-8 byte offsets");
  const sealed = structuredClone(desk.sealed);
  const filing = structuredClone(desk.filing);
  const realKey = desk.signingKey;
  const version = desk.version;
  const signatureResults = [];
  const signedDigests = [];
  const hashedPayloads = [];
  desk.subtle = {
    importKey: subtle.importKey.bind(subtle),
    exportKey: subtle.exportKey.bind(subtle),
    async digest(algorithm, data) {
      assert.equal(algorithm, "SHA-256");
      hashedPayloads.push(Buffer.from(data));
      return subtle.digest(algorithm, data);
    },
    async verify(algorithm, key, signature, data) {
      assert.equal(algorithm.name, "ECDSA");
      assert.equal(algorithm.hash, "SHA-256");
      assert.equal(key.algorithm.namedCurve, "P-256");
      signedDigests.push(JSON.parse(Buffer.from(data)).manifestDigest);
      const valid = await subtle.verify(algorithm, key, signature, data);
      signatureResults.push(valid);
      return valid;
    },
  };
  const drill = await SealTamper.runByteDrill(desk);
  const { original, tampered, change, clean, changed } = drill;
  assert.equal(drill.ephemeral, false);
  assert.deepEqual(original, bundle);
  assert.notEqual(original.manifest, desk.sealed.manifest);
  assert.deepEqual(tampered.certificate, original.certificate);
  assert.deepEqual({ ...tampered, manifest: original.manifest }, original);

  const before = Buffer.from(Digest.canonical(original.manifest));
  const after = Buffer.from(Digest.canonical(tampered.manifest));
  assert.equal(after.length, before.length);
  assert.deepEqual([...before.keys()].filter(index => before[index] !== after[index]), [change.offset]);
  assert.equal(change.field, "totals.totalPayableCents");
  assert.equal(change.before, before[change.offset]);
  assert.equal(change.after, after[change.offset]);
  assert.equal(change.before ^ change.after, 1);
  assert.equal(Math.abs(tampered.manifest.totals.totalPayableCents - original.manifest.totals.totalPayableCents), 1);
  assert.deepEqual(hashedPayloads, [before, after]);
  assert.deepEqual(signatureResults, [true, false]);
  assert.deepEqual(signedDigests, [clean.recomputed, changed.recomputed]);
  assert.deepEqual([clean.commitmentMatches, clean.signatureValid], [true, true]);
  assert.deepEqual([changed.commitmentMatches, changed.signatureValid], [false, false]);
  assert.equal(changed.committed, clean.committed);
  assert.notEqual(changed.recomputed, clean.committed);
  assert.deepEqual(await SealTamper.checkByteCopy(original, desk.subtle), clean);
  assert.deepEqual(signatureResults, [true, false, true]);

  assertPublicCopies(drill);
  for (const copy of [original, tampered]) {
    const json = JSON.stringify(copy);
    assert.equal(json.includes(desk.vault.values.taxId), false);
    assert.equal(json.includes(desk.sealed.commitmentNonce), false);
  }
  assert.equal(desk.version, version);
  assert.equal(desk.signingKey, realKey);
  assert.deepEqual(desk.filing, filing);
  assert.deepEqual(desk.sealed, sealed);
  assert.equal((await desk.verifySeal()).valid, true);
});

test("the drill refuses each private field at any depth in either certificate JSON", async () => {
  const { desk } = await sealedBundle();
  const { original, tampered } = await SealTamper.runByteDrill(desk);
  for (const bundle of [original, tampered]) {
    for (const field of privateFields) {
      const nested = { ...bundle, evidence: [{ entry: { [field]: "withheld" } }] };
      await assert.rejects(SealTamper.checkByteCopy(nested, subtle), /private ledger field/);
      const inText = { ...bundle, note: `Hidden field: ${field}` };
      await assert.rejects(SealTamper.checkByteCopy(inText, subtle), /private ledger field/);
    }
  }
});
