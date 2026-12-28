// The seal tamper test: raise the freight total by $1 in a copy of a certificate bundle,
// then run the same SHA-256 commitment and ECDSA P-256 checks as any verifier. No DOM
// here, so the Node tests run the same code.
import { CustomsEngine } from "./customs-engine.js";
import { Digest } from "./digest.js";
import { CustomsSeal } from "./seal.js";

/**
 * Forges a $1 change and checks bundles.
 */
export class SealTamper {
  static DELTA_CENTS = 100;
  // Fields of the sealed HarborQuote quote token: origin, main and destination cents.
  static FREIGHT_FIELDS = [10, 11, 12];
  static MAIN_FREIGHT_FIELD = 11;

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
