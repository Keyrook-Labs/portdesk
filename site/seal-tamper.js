// Customs seal drills run on copies. No DOM here, so Node tests run the same checks.
import { CustomsEngine } from "./customs-engine.js";
import { Digest } from "./digest.js";
import { CustomsSeal } from "./seal.js";

/**
 * Runs the one-byte drill and the freight-total demonstration.
 */
export class SealTamper {
  static DRILL_NOTE = "in-tab drill only — filing unchanged";
  static DELTA_CENTS = 100;
  // Fields of the sealed HarborQuote quote token: origin, main and destination cents.
  static FREIGHT_FIELDS = [10, 11, 12];
  static MAIN_FREIGHT_FIELD = 11;

  /**
   * Prepare the visitor's certificate or sign a public draft snapshot with a one-use key.
   * The draft certificate lives only in the drill and never enters the filing workflow.
   */
  static async runByteDrill(desk) {
    const { subtle, sealed } = desk;
    let seal = sealed;
    if (!seal) {
      const manifest = desk.publicManifest(SealTamper.DRILL_NOTE);
      const signedAt = desk.clock().toISOString();
      const key = await CustomsSeal.createKey(subtle);
      const certificate = await CustomsSeal.sign(manifest, key, signedAt, subtle);
      seal = { manifest, certificate };
    }
    const original = await CustomsSeal.exportBundle(seal, subtle);
    if (!sealed) {
      original.note = SealTamper.DRILL_NOTE;
    }

    const clean = await SealTamper.checkByteCopy(original, subtle);
    if (!clean.commitmentMatches || !clean.signatureValid) {
      throw new Error("The source seal failed verification.");
    }
    const { bundle: tampered, change } = SealTamper.flipByte(original);
    const changed = await SealTamper.checkByteCopy(tampered, subtle);
    if (changed.commitmentMatches || changed.signatureValid) {
      throw new Error("The one-byte change was not rejected by both checks.");
    }
    return { original, tampered, change, clean, changed, ephemeral: !sealed };
  }

  /**
   * Flip the low bit of the final ASCII digit of totalPayableCents in canonical UTF-8.
   * Only the copied manifest changes. Keep the original digest, signature and keys.
   */
  static flipByte(bundle) {
    const canonical = Digest.canonical(bundle.manifest);
    const field = /"totalPayableCents":-?\d+(?=[,}])/.exec(canonical);
    if (!field || !Number.isSafeInteger(bundle.manifest.totals?.totalPayableCents)) {
      throw new Error("The signed manifest has no payable total in cents.");
    }
    const encoder = new TextEncoder();
    const bytes = encoder.encode(canonical);
    const offset = encoder.encode(canonical.slice(0, field.index + field[0].length)).length - 1;
    const before = bytes[offset];
    bytes[offset] ^= 1;
    const after = bytes[offset];
    const copy = structuredClone(bundle);
    copy.manifest = JSON.parse(new TextDecoder().decode(bytes));
    return { bundle: copy, change: { field: "totals.totalPayableCents", offset, before, after } };
  }

  // Check both proofs even after the stored digest mismatches. The signature covers a
  // digest envelope, so verify the original signature against the recomputed digest.
  static async checkByteCopy(bundle, subtle) {
    const json = JSON.stringify(bundle);
    if (CustomsSeal.privateKeysIn(bundle).length
      || /\b(?:wholesaleCostUsd|exporterTaxId|targetMarginPct|supplierName)\b/.test(json)) {
      throw new Error("A private ledger field was found in the drill certificate.");
    }
    const { certificate, manifest } = bundle;
    const bytes = new TextEncoder().encode(Digest.canonical(manifest));
    const digest = await subtle.digest("SHA-256", bytes);
    const recomputed = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    const committed = certificate.manifestDigest;
    const key = await subtle.importKey("jwk", certificate.publicKey, CustomsSeal.ALGORITHM, false, ["verify"]);
    const signatureValid = await CustomsSeal.verifySignature({ ...certificate, manifestDigest: recomputed }, key, subtle);
    return { committed, recomputed, commitmentMatches: committed === recomputed, signatureValid };
  }

  /**
   * The freight total sealed in a manifest.
   *
   * :param manifest: A sealed manifest.
   * :return: US cents, or null when the manifest holds no HarborQuote quote.
   */
  static freightCents(manifest) {
    const parts = String(manifest?.freightQuoteToken ?? "").split(".");
    if (parts[0] !== "HQ1" || parts.length !== 19) {
      return null;
    }
    const cents = SealTamper.FREIGHT_FIELDS.reduce((sum, index) => sum + Number(parts[index]), 0);
    return Number.isSafeInteger(cents) ? cents : null;
  }

  /**
   * Copy a bundle and add $1 to the main freight inside its sealed quote. Nothing else
   * changes, and the bundle given is left as it was.
   *
   * :param bundle: A certificate bundle whose manifest holds a freight quote.
   * :return: {bundle, change: {field, before, after}}.
   */
  static tamper(bundle) {
    const before = SealTamper.freightCents(bundle.manifest);
    if (before === null) {
      throw new Error("This certificate holds no freight quote to change.");
    }
    const copy = structuredClone(bundle);
    const parts = copy.manifest.freightQuoteToken.split(".");
    parts[SealTamper.MAIN_FREIGHT_FIELD] = String(Number(parts[SealTamper.MAIN_FREIGHT_FIELD]) + SealTamper.DELTA_CENTS);
    copy.manifest.freightQuoteToken = parts.join(".");
    return { bundle: copy, change: { field: "manifest.freightQuoteToken", before: CustomsEngine.usd(before), after: CustomsEngine.usd(before + SealTamper.DELTA_CENTS) } };
  }

  /**
   * Verify a bundle and set the committed digest beside the one its manifest hashes to now.
   *
   * :param bundle: A certificate bundle.
   * :param subtle: The SubtleCrypto to use.
   * :return: A promise of {intact, code, reason, committed, recomputed, differing}.
   */
  static async check(bundle, subtle = globalThis.crypto.subtle) {
    const { valid, code, reason } = await CustomsSeal.verifyBundle(bundle, subtle);
    const committed = bundle.certificate.manifestDigest;
    const recomputed = Digest.sha256Hex(Digest.canonical(bundle.manifest));
    return { intact: valid, code, reason, committed, recomputed, differing: [...recomputed].filter((char, index) => char !== committed[index]).length };
  }
}
