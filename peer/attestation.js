// Checks this site's publisher attestation in the visitor's browser and shows the result in
// the masthead pill. attestation.json (format agentify-dom/attestation/v1) lists the SHA-256
// of the public agent files, the publisher's public key and an ECDSA P-256 signature over
// its canonical JSON. The pill turns emerald only after the signature, the key fingerprint,
// this page's origin and every file digest check out here. BeaconGrid's prober makes the
// same checks from another origin. scripts/sign-attestations.mjs writes the file.
// site/attestation.js and peer/attestation.js are the same file.
import { Digest } from "./digest.js";

/**
 * Verifies a publisher attestation with Web Crypto.
 */
export class Attestation {
  static TYPE = "agentify-dom/attestation/v1";
  static KEY = { name: "ECDSA", namedCurve: "P-256" };
  static SIGNATURE = { name: "ECDSA", hash: "SHA-256" };

  static LABELS = {
    verified: "Publisher attested · ECDSA P-256",
    failed: "Attestation failed",
    "other-origin": "Attested for another address",
    unchecked: "Attestation unchecked",
  };

  /**
   * The key's fingerprint: "sha256:" and the SHA-256 of its canonical public JWK.
   *
   * :param jwk: A P-256 public JWK.
   * :return: The fingerprint.
   */
  static fingerprint({ crv, kty, x, y }) {
    return `sha256:${Digest.sha256Hex(Digest.canonical({ crv, kty, x, y }))}`;
  }

  /**
   * Check the format, the key fingerprint and the signature.
   *
   * :param attestation: The parsed attestation.json.
   * :param subtle: The SubtleCrypto to use.
   * :return: A promise of {ok: true} or {ok: false, reason}.
   */
  static async verifySignature(attestation, subtle = globalThis.crypto.subtle) {
    const jwk = attestation?.publicKeyJwk;
    if (attestation?.type !== Attestation.TYPE || !jwk || !Array.isArray(attestation.subjects) || typeof attestation.signature !== "string") {
      return { ok: false, reason: "Not a publisher attestation." };
    }
    if (attestation.keyFingerprint !== Attestation.fingerprint(jwk)) {
      return { ok: false, reason: "The key fingerprint does not match the public key." };
    }
    const { signature, ...payload } = attestation;
    try {
      const key = await subtle.importKey("jwk", { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y, ext: true }, Attestation.KEY, false, ["verify"]);
      const bytes = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
      const valid = await subtle.verify(Attestation.SIGNATURE, key, bytes, new TextEncoder().encode(Digest.canonical(payload)));
      return valid ? { ok: true } : { ok: false, reason: "The signature does not verify with the publisher's public key." };
    } catch (error) {
      return { ok: false, reason: `The signature could not be checked: ${error.message}` };
    }
  }

  /**
   * The full check: signature, every listed file and the origin.
   *
   * :param attestation: The parsed attestation.json.
   * :param options: {origin, read(path) → Promise of bytes or null, subtle}.
   * :return: A promise of {state, reason}. state is "verified", "failed" (bad signature or
   *   a changed file), "unchecked" (a file could not be read) or "other-origin".
   */
  static async verify(attestation, { origin, read, subtle = globalThis.crypto.subtle }) {
    const signature = await Attestation.verifySignature(attestation, subtle);
    if (!signature.ok) {
      return { state: "failed", reason: signature.reason };
    }
    const changed = [];
    const unread = [];
    await Promise.all(attestation.subjects.map(async subject => {
      const path = String(subject?.path);
      // Only files under this site: no parent folders and no other hosts.
      const bytes = /^\/|\.\.|:/.test(path) ? null : await read(path).catch(() => null);
      if (!bytes) {
        unread.push(path);
        return;
      }
      const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
      if (Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") !== subject.sha256) {
        changed.push(path);
      }
    }));
    if (changed.length) {
      return { state: "failed", reason: `Changed since signing: ${changed.sort().join(", ")}.` };
    }
    if (unread.length) {
      return { state: "unchecked", reason: `Could not read: ${unread.sort().join(", ")}.` };
    }
    if (!attestation.origins?.includes(origin)) {
      return { state: "other-origin", reason: `The signature and files check out, but the publisher signed them for ${(attestation.origins || []).join(", ")}, not ${origin}.` };
    }
    return { state: "verified", reason: `Checked in this browser: the ECDSA P-256 signature and the SHA-256 of ${attestation.subjects.length} public agent files match.` };
  }

  /**
   * Fetch attestation.json next to this module, verify it and fill the pill. A site with no
   * attestation.json shows no pill.
   *
   * :param pill: The pill element, a link to attestation.json.
   * :return: A promise of the result, or null.
   */
  static async mount(pill) {
    const file = path => new URL(path, new URL("./", import.meta.url));
    let attestation;
    try {
      const response = await fetch(file("attestation.json"), { cache: "no-cache" });
      attestation = response.ok ? await response.json() : null;
    } catch (error) {
      attestation = null;
    }
    if (!attestation) {
      return null;
    }
    pill.textContent = "Checking attestation…";
    pill.hidden = false;
    const read = async path => {
      const response = await fetch(file(path), { cache: "no-cache" });
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    };
    const result = globalThis.crypto?.subtle
      ? await Attestation.verify(attestation, { origin: location.origin, read })
      : { state: "unchecked", reason: "Web Crypto needs HTTPS or localhost." };
    const signed = result.state === "verified" ? ` Key ${attestation.keyFingerprint.slice(0, 23)}…, signed ${String(attestation.issuedAt).slice(0, 10)}.` : "";
    pill.dataset.state = result.state;
    pill.textContent = Attestation.LABELS[result.state];
    pill.title = `${result.reason}${signed}`;
    return result;
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  const pill = document.getElementById("publisher-pill");
  if (pill) {
    Attestation.mount(pill).catch(error => console.error("Publisher attestation check failed", error));
  }
}
