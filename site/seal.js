// The Pre-Clearance Certificate: an ECDSA P-256 signature over the SHA-256 digest of the
// sealed manifest, made with Web Crypto in the visitor's browser. The private key is
// created non-extractable for this page session; the certificate carries the public key
// as a JWK, so anyone can verify it offline. A sealed filing exports as a self-contained
// .portdesk-seal.json bundle (manifest, digest, signature, public key as JWK and SPKI);
// verifyCertificateBundle() checks any such file with nothing but Web Crypto.
import { Digest } from "./digest.js";

// Names that belong to the confidential ledger (sly_data). None may appear in a bundle.
const PRIVATE_KEYS = new Set(["taxId", "commitmentNonce", "unitCosts", "unitCostCents", "minMarginPct", "minMarginBp", "sly_data", "margin", "private_margin_check", "private_seal_ledger"]);

/**
 * Signs and verifies customs seals with crypto.subtle.
 */
export class CustomsSeal {
  static ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
  static SIGN = { name: "ECDSA", hash: "SHA-256" };
  static BUNDLE_FORMAT = "portdesk-seal-bundle/1";

  /**
   * Create a session key pair. The private key cannot be exported.
   *
   * :param subtle: The SubtleCrypto to use (tests pass Node's).
   * :return: A promise of {privateKey, publicJwk}.
   */
  static async createKey(subtle = globalThis.crypto.subtle) {
    const pair = await subtle.generateKey(CustomsSeal.ALGORITHM, false, ["sign", "verify"]);
    const publicJwk = await subtle.exportKey("jwk", pair.publicKey);
    return {
      privateKey: pair.privateKey,
      publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
    };
  }

  /**
   * Encode bytes as base64url without padding.
   *
   * :param buffer: An ArrayBuffer.
   * :return: The base64url text.
   */
  static base64url(buffer) {
    let binary = "";
    for (const byte of new Uint8Array(buffer)) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /**
   * Decode base64url text.
   *
   * :param text: The base64url text.
   * :return: A Uint8Array.
   */
  static fromBase64url(text) {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  /**
   * Sign a manifest. The signature covers the canonical JSON of {manifestDigest, filingId,
   * signedAt, publicKey}, so none of them can be swapped.
   *
   * :param manifest: The public manifest to seal (plain JSON).
   * :param key: The result of createKey().
   * :param signedAt: An ISO timestamp.
   * :param subtle: The SubtleCrypto to use.
   * :return: A promise of the certificate.
   */
  static async sign(manifest, key, signedAt, subtle = globalThis.crypto.subtle) {
    const manifestDigest = Digest.sha256Hex(Digest.canonical(manifest));
    const filingId = `PD-${signedAt.slice(0, 10).replace(/-/g, "")}-${manifestDigest.slice(0, 6).toUpperCase()}`;
    const payload = { algorithm: "ECDSA-P256-SHA256", filingId, manifestDigest, signedAt, publicKey: key.publicJwk };
    const signature = await subtle.sign(CustomsSeal.SIGN, key.privateKey, new TextEncoder().encode(Digest.canonical(payload)));
    return { ...payload, signature: CustomsSeal.base64url(signature) };
  }

  /**
   * Verify a certificate against a manifest.
   *
   * :param certificate: A certificate from sign().
   * :param manifest: The manifest it should cover.
   * :param subtle: The SubtleCrypto to use.
   * :return: A promise of {valid, reason}.
   */
  static async verify(certificate, manifest, subtle = globalThis.crypto.subtle) {
    const digest = Digest.sha256Hex(Digest.canonical(manifest));
    if (digest !== certificate.manifestDigest) {
      return { valid: false, reason: "The manifest digest does not match: the manifest changed after sealing." };
    }
    const { signature, ...payload } = certificate;
    const publicKey = await subtle.importKey("jwk", { ...certificate.publicKey, ext: true }, CustomsSeal.ALGORITHM, false, ["verify"]);
    const ok = await subtle.verify(CustomsSeal.SIGN, publicKey, CustomsSeal.fromBase64url(signature), new TextEncoder().encode(Digest.canonical(payload)));
    return ok ? { valid: true, reason: "Signature valid: ECDSA P-256 over SHA-256." } : { valid: false, reason: "The signature does not verify with the certificate's public key." };
  }

  /**
   * Standard base64 (for the SPKI DER, as in a PEM body).
   *
   * :param buffer: An ArrayBuffer.
   * :return: The base64 text.
   */
  static base64(buffer) {
    let binary = "";
    for (const byte of new Uint8Array(buffer)) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  }

  /**
   * Build the downloadable certificate bundle for a sealed filing. Only the signed public
   * manifest and the certificate are copied; the confidential ledger is never read.
   *
   * :param sealed: {certificate, manifest} from ClearanceDesk.sealed.
   * :param subtle: The SubtleCrypto to use (for the SPKI form of the public key).
   * :return: A promise of the bundle (plain JSON).
   */
  static async exportBundle(sealed, subtle = globalThis.crypto.subtle) {
    const { algorithm, filingId, manifestDigest, signedAt, publicKey, signature } = sealed.certificate;
    const jwk = { kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x, y: publicKey.y };
    const key = await subtle.importKey("jwk", { ...jwk, ext: true }, CustomsSeal.ALGORITHM, true, ["verify"]);
    const bundle = {
      format: CustomsSeal.BUNDLE_FORMAT,
      note: "Exporter's own pre-clearance seal from PortDesk, not a customs authority decision. Private ledger values (tax ID, wholesale costs, margin floor) are not included; the tax ID appears only as a salted SHA-256 commitment.",
      canonicalization: "JSON with object keys sorted at every level and no whitespace, UTF-8. certificate.manifestDigest is SHA-256 of the canonical manifest; certificate.signature is ECDSA P-256 / SHA-256 (IEEE P1363, base64url) over the canonical certificate without its signature field.",
      certificate: { algorithm, filingId, manifestDigest, signedAt, publicKey: jwk, signature },
      publicKeySpki: CustomsSeal.base64(await subtle.exportKey("spki", key)),
      manifest: structuredClone(sealed.manifest),
    };
    const leaked = CustomsSeal.privateKeysIn(bundle);
    if (leaked.length) {
      throw new Error(`Refusing to export private fields: ${leaked.join(", ")}.`);
    }
    return bundle;
  }

  /**
   * The private ledger key names found anywhere in a JSON value.
   *
   * :param value: A JSON value.
   * :return: The key names found.
   */
  static privateKeysIn(value) {
    const found = [];
    const walk = node => {
      if (node && typeof node === "object") {
        for (const [key, child] of Object.entries(node)) {
          if (PRIVATE_KEYS.has(key)) {
            found.push(key);
          }
          walk(child);
        }
      }
    };
    walk(value);
    return found;
  }

  /**
   * Verify a certificate bundle on its own: parse it, check its fields, re-hash the
   * canonical manifest, check the SPKI matches the JWK, and run crypto.subtle.verify.
   *
   * :param input: The bundle, or its JSON text.
   * :param subtle: The SubtleCrypto to use.
   * :return: A promise of {valid, code, reason, filingId?, manifest?}. code is one of
   *   verified, malformed, missing-fields, unsupported, digest-mismatch, key-mismatch,
   *   key-invalid, signature-invalid.
   */
  static async verifyBundle(input, subtle = globalThis.crypto.subtle) {
    let bundle = input;
    if (typeof input === "string") {
      try {
        bundle = JSON.parse(input);
      } catch (error) {
        return { valid: false, code: "malformed", reason: `The file is not valid JSON (${error.message}).` };
      }
    }
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) {
      return { valid: false, code: "malformed", reason: "The file does not hold a certificate object." };
    }
    const cert = bundle.certificate;
    const missing = [];
    if (bundle.format !== CustomsSeal.BUNDLE_FORMAT) {
      missing.push(`format (expected ${CustomsSeal.BUNDLE_FORMAT})`);
    }
    if (!bundle.manifest || typeof bundle.manifest !== "object" || Array.isArray(bundle.manifest)) {
      missing.push("manifest");
    }
    if (!cert || typeof cert !== "object") {
      missing.push("certificate");
    } else {
      for (const field of ["algorithm", "filingId", "manifestDigest", "signedAt", "signature"]) {
        if (typeof cert[field] !== "string" || !cert[field]) {
          missing.push(`certificate.${field}`);
        }
      }
      for (const field of ["kty", "crv", "x", "y"]) {
        if (!cert.publicKey || typeof cert.publicKey[field] !== "string") {
          missing.push(`certificate.publicKey.${field}`);
        }
      }
    }
    if (missing.length) {
      return { valid: false, code: "missing-fields", reason: `Missing or wrong fields: ${missing.join(", ")}.` };
    }
    const filingId = cert.filingId;
    if (cert.algorithm !== "ECDSA-P256-SHA256" || cert.publicKey.kty !== "EC" || cert.publicKey.crv !== "P-256") {
      return { valid: false, code: "unsupported", filingId, reason: `Unsupported algorithm ${cert.algorithm} on a ${cert.publicKey.kty}/${cert.publicKey.crv} key; expected ECDSA-P256-SHA256 on EC/P-256.` };
    }
    const digest = Digest.sha256Hex(Digest.canonical(bundle.manifest));
    if (digest !== cert.manifestDigest) {
      return { valid: false, code: "digest-mismatch", filingId, reason: `Digest tampered: the manifest hashes to SHA-256 ${digest.slice(0, 16)}…, but the certificate commits to ${cert.manifestDigest.slice(0, 16)}…. The manifest changed after sealing.` };
    }
    const jwk = { kty: cert.publicKey.kty, crv: cert.publicKey.crv, x: cert.publicKey.x, y: cert.publicKey.y };
    let publicKey;
    try {
      publicKey = await subtle.importKey("jwk", { ...jwk, ext: true }, CustomsSeal.ALGORITHM, true, ["verify"]);
    } catch (error) {
      return { valid: false, code: "key-invalid", filingId, reason: "The public key is not a valid P-256 point." };
    }
    if (bundle.publicKeySpki !== undefined) {
      const spki = CustomsSeal.base64(await subtle.exportKey("spki", publicKey));
      if (bundle.publicKeySpki !== spki) {
        return { valid: false, code: "key-mismatch", filingId, reason: "The SPKI public key does not match the signed JWK public key." };
      }
    }
    const payload = { algorithm: cert.algorithm, filingId, manifestDigest: cert.manifestDigest, signedAt: cert.signedAt, publicKey: jwk };
    let ok = false;
    try {
      ok = await subtle.verify(CustomsSeal.SIGN, publicKey, CustomsSeal.fromBase64url(cert.signature), new TextEncoder().encode(Digest.canonical(payload)));
    } catch (error) {
      ok = false;
    }
    if (!ok) {
      return { valid: false, code: "signature-invalid", filingId, reason: "Signature invalid: the digest matches the manifest, but the ECDSA P-256 signature does not verify with the certificate's public key. The digest or certificate was recomputed without the private key." };
    }
    return { valid: true, code: "verified", filingId, manifest: bundle.manifest, reason: `Manifest re-hashed to SHA-256 ${digest.slice(0, 16)}…; ECDSA P-256 signature verified with the certificate's public key.` };
  }
}

/**
 * Export a sealed filing as a certificate bundle. See CustomsSeal.exportBundle.
 *
 * :param sealed: {certificate, manifest}.
 * :param subtle: The SubtleCrypto to use.
 * :return: A promise of the bundle.
 */
export function exportCertificateBundle(sealed, subtle) {
  return CustomsSeal.exportBundle(sealed, subtle);
}

/**
 * Verify a certificate bundle or its JSON text. See CustomsSeal.verifyBundle.
 *
 * :param bundle: The bundle or its JSON text.
 * :param subtle: The SubtleCrypto to use.
 * :return: A promise of {valid, code, reason, ...}.
 */
export function verifyCertificateBundle(bundle, subtle) {
  return CustomsSeal.verifyBundle(bundle, subtle);
}
