// The Pre-Clearance Certificate: an ECDSA P-256 signature over the SHA-256 digest of the
// sealed manifest, made with Web Crypto in the visitor's browser. The private key is
// created non-extractable for this page session; the certificate carries the public key
// as a JWK, so anyone can verify it offline.
import { Digest } from "./digest.js";

/**
 * Signs and verifies customs seals with crypto.subtle.
 */
export class CustomsSeal {
  static ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
  static SIGN = { name: "ECDSA", hash: "SHA-256" };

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
}
