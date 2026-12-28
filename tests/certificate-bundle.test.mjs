// The downloadable .portdesk-seal.json certificate: it carries no confidential ledger
// value, and verifyCertificateBundle() accepts a real bundle and rejects every forgery.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { CustomsSeal, exportCertificateBundle, verifyCertificateBundle } from "../site/seal.js";
import { Digest } from "../site/digest.js";
import { fixedClock, readyToSeal } from "./helpers.mjs";

const subtle = webcrypto.subtle;
const PRIVATE = { taxId: "VN-TAX-0399517", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };

/**
 * A desk with distinctive private values, sealed with a real ECDSA P-256 key.
 */
async function sealedDesk() {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: "Nguyen Thi Lan", acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, true, receipt.reason);
  return desk;
}

test("the exported certificate bundle carries no taxId, unitCosts or minMarginPct", async () => {
  const desk = await sealedDesk();
  const bundle = await exportCertificateBundle(desk.sealed, subtle);
  assert.equal(bundle.format, "portdesk-seal-bundle/1");
  assert.deepEqual(Object.keys(bundle).sort(), ["canonicalization", "certificate", "format", "manifest", "note", "publicKeySpki"]);
  assert.deepEqual(Object.keys(bundle.certificate).sort(), ["algorithm", "filingId", "manifestDigest", "publicKey", "signature", "signedAt"]);
  assert.deepEqual(Object.keys(bundle.certificate.publicKey).sort(), ["crv", "kty", "x", "y"], "public JWK only, no d");
  assert.deepEqual(CustomsSeal.privateKeysIn(bundle), []);
  const text = JSON.stringify(bundle);
  for (const key of ["taxId", "commitmentNonce", "unitCosts", "unitCostCents", "minMarginPct", "minMarginBp", "sly_data", "private_seal_ledger"]) {
    assert.ok(!text.includes(`"${key}"`), `${key} is in the bundle`);
  }
  // No private value, in any spelling the vault or a receipt would use. Hashes, keys,
  // nonces and tokens are random hex or base64, so they are left out of the scan.
  const values = desk.vault.values;
  assert.ok(!text.includes(values.taxId), "the tax ID leaked into the bundle");
  const { manifestDigest, signature, publicKey, ...certRest } = bundle.certificate;
  const { exporterTaxIdCommitment, freightQuoteToken, ...manifestRest } = bundle.manifest;
  assert.equal(bundle.manifest.commitmentNonce, undefined, "commitment nonce stays private to prevent tax ID brute-force");
  const plain = JSON.stringify({ certRest, manifestRest, note: bundle.note });
  for (const value of ["0399517", "73.17", "7317", "158.41", "15841", "17.5", "1750"]) {
    assert.ok(!plain.includes(value), `${value} leaked into the bundle`);
  }
  assert.equal(bundle.manifest.exporterTaxIdCommitment.length, 64, "the tax ID travels only as a commitment");
  // The bundle does not alias the desk's sealed manifest.
  bundle.manifest.declarant = "Someone else";
  assert.equal(desk.sealed.manifest.declarant, "Nguyen Thi Lan");
});

test("exportBundle refuses to write a manifest that carries a private field", async () => {
  const desk = await sealedDesk();
  const polluted = { ...desk.sealed, manifest: { ...desk.sealed.manifest, extra: { unitCosts: { "SHRIMP-1620": 73.17 } } } };
  await assert.rejects(CustomsSeal.exportBundle(polluted, subtle), /unitCosts/);
});

test("verifyCertificateBundle passes on a real signed bundle, as an object and as file text", async () => {
  const desk = await sealedDesk();
  const bundle = await exportCertificateBundle(desk.sealed, subtle);
  const direct = await verifyCertificateBundle(bundle, subtle);
  assert.equal(direct.valid, true, direct.reason);
  assert.equal(direct.code, "verified");
  assert.equal(direct.filingId, desk.sealed.certificate.filingId);
  const fromFile = await verifyCertificateBundle(`${JSON.stringify(bundle, null, 2)}\n`, subtle);
  assert.equal(fromFile.valid, true, fromFile.reason);
  assert.equal(fromFile.manifest.declarant, "Nguyen Thi Lan");
  // The SPKI is a real DER SubjectPublicKeyInfo for the same key.
  const spkiKey = await subtle.importKey("spki", Buffer.from(bundle.publicKeySpki, "base64"), CustomsSeal.ALGORITHM, true, ["verify"]);
  const jwk = await subtle.exportKey("jwk", spkiKey);
  assert.deepEqual([jwk.x, jwk.y], [bundle.certificate.publicKey.x, bundle.certificate.publicKey.y]);
});

test("verifyCertificateBundle fails when a single byte of the manifest is altered", async () => {
  const desk = await sealedDesk();
  const text = JSON.stringify(await exportCertificateBundle(desk.sealed, subtle), null, 2);
  const at = text.indexOf('"declarant": "Nguyen Thi Lan"') + '"declarant": "N'.length;
  assert.ok(at > 20);
  const altered = `${text.slice(0, at)}${text[at] === "g" ? "h" : "g"}${text.slice(at + 1)}`;
  assert.equal(altered.length, text.length);
  const check = await verifyCertificateBundle(altered, subtle);
  assert.equal(check.valid, false);
  assert.equal(check.code, "digest-mismatch");
  assert.match(check.reason, /Digest tampered/);
  // A one-cent change to a total fails the same way.
  const bundle = JSON.parse(text);
  bundle.manifest.totals.totalPayableCents += 1;
  assert.equal((await verifyCertificateBundle(bundle, subtle)).code, "digest-mismatch");
});

test("verifyCertificateBundle fails when the digest is recomputed without the private key", async () => {
  const desk = await sealedDesk();
  const bundle = await exportCertificateBundle(desk.sealed, subtle);
  bundle.manifest.totals.totalPayableCents = Math.round(bundle.manifest.totals.totalPayableCents * 0.8);
  bundle.certificate.manifestDigest = Digest.sha256Hex(Digest.canonical(bundle.manifest));
  const check = await verifyCertificateBundle(bundle, subtle);
  assert.equal(check.valid, false);
  assert.equal(check.code, "signature-invalid");
  assert.match(check.reason, /Signature invalid/);
  // Re-signing with a fresh key does not help: the SPKI no longer matches the JWK.
  const forger = await CustomsSeal.createKey(subtle);
  const resigned = await CustomsSeal.sign(bundle.manifest, forger, bundle.certificate.signedAt, subtle);
  const swapped = { ...bundle, certificate: resigned };
  assert.equal((await verifyCertificateBundle(swapped, subtle)).code, "key-mismatch");
  // A corrupted signature is rejected, not thrown.
  const genuine = await exportCertificateBundle(desk.sealed, subtle);
  genuine.certificate.signature = "not*base64url";
  assert.equal((await verifyCertificateBundle(genuine, subtle)).code, "signature-invalid");
});

test("verifyCertificateBundle fails gracefully on malformed JSON and missing fields", async () => {
  for (const input of ["", "{", "not json at all", "{\"certificate\": }"]) {
    const check = await verifyCertificateBundle(input, subtle);
    assert.equal(check.valid, false);
    assert.equal(check.code, "malformed", input);
  }
  for (const input of ["null", "[]", "42", "\"text\""]) {
    assert.equal((await verifyCertificateBundle(input, subtle)).code, "malformed", input);
  }
  const desk = await sealedDesk();
  const bundle = await exportCertificateBundle(desk.sealed, subtle);
  const noSignature = structuredClone(bundle);
  delete noSignature.certificate.signature;
  const missing = await verifyCertificateBundle(noSignature, subtle);
  assert.equal(missing.code, "missing-fields");
  assert.match(missing.reason, /certificate\.signature/);
  const noManifest = structuredClone(bundle);
  delete noManifest.manifest;
  assert.match((await verifyCertificateBundle(noManifest, subtle)).reason, /manifest/);
  const wrongFormat = { ...bundle, format: "something-else" };
  assert.equal((await verifyCertificateBundle(wrongFormat, subtle)).code, "missing-fields");
  const badKey = structuredClone(bundle);
  badKey.certificate.publicKey.x = "AAAA";
  delete badKey.publicKeySpki;
  assert.equal((await verifyCertificateBundle(badKey, subtle)).valid, false);
  const otherCurve = structuredClone(bundle);
  otherCurve.certificate.publicKey.crv = "P-384";
  assert.equal((await verifyCertificateBundle(otherCurve, subtle)).code, "unsupported");
});
