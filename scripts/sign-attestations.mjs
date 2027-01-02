// Sign each site's agent files with its publisher key and write <folder>/attestation.json in
// the agentify-dom/attestation/v1 format: the publisher's public JWK, the SHA-256 of every
// public agent file and an ECDSA P-256 signature over the canonical JSON. BeaconGrid's prober
// verifies it from another origin; site/attestation.js re-checks it in the visitor's browser.
//
// The private keys live in .keys/ (git-ignored, mode 0600) and never go into a site folder.
// An attestation that still matches its files and addresses is left byte for byte, so running
// this twice changes nothing. A missing key is created when something needs signing.
//
// Usage: node scripts/sign-attestations.mjs          signs site/ and peer/
// scripts/build-pages.mjs calls signFolder() for docs/ and docs/peer/.
import { createHash, webcrypto } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Attestation } from "../site/attestation.js";
import { Digest } from "../site/digest.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const KEY_DIR = path.join(ROOT, ".keys");

// Where each site is published.
export const PUBLISHED = {
  portdesk: "https://keyrook-labs.github.io/portdesk/",
  harborquote: "https://harborquote-peer.pages.dev/",
};

export const PUBLISHERS = {
  portdesk: { name: "PortDesk (Keyrook Labs)", contact: "https://github.com/Keyrook-Labs/portdesk" },
  harborquote: { name: "HarborQuote (Keyrook Labs)", contact: "https://github.com/Keyrook-Labs/portdesk" },
};

// What another site's agent reads (manifest, network and its source, discovery files) and
// what it runs (site actions, the bridge and every module the bridge imports).
// PortDesk also attests the customs seal and drill modules. The official runtime/ is
// not listed: oaw-audit check C04 compares it with the published runtime.
const COMMON = [
  "agent-manifest.json", "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json",
  ".well-known/agent-card.json", ".well-known/agentfacts.json",
  "site-actions.js", "bridge/agent-manifest.json", "bridge/bridge-actions.js", "digest.js",
];
export const SUBJECTS = {
  portdesk: [...COMMON, "portdesk.network.json", "portdesk.hocon", "customs-data.js", "customs-engine.js", "fx-rates.js", "seal.js", "seal-tamper.js"],
  harborquote: [...COMMON, "harborquote.network.json", "harborquote.hocon", "freight-engine.js", "quote-actions.js", "quote-desk.js"],
};

// The source folders, with the addresses each is served from. peer/ can be deployed to
// HarborQuote's own origin as it is, so it names that address as well as the local ones.
export const SOURCE_SITES = [
  { folder: "site", network: "portdesk", sites: ["http://127.0.0.1:8080/", "http://localhost:8080/"] },
  { folder: "peer", network: "harborquote", sites: ["http://localhost:8081/", "http://127.0.0.1:8081/", PUBLISHED.harborquote] },
];

/**
 * Read attestation.json from a folder.
 *
 * :param dir: A site folder.
 * :return: A promise of the parsed attestation, or null.
 */
export async function readAttestation(dir) {
  try {
    return JSON.parse(await readFile(path.join(dir, "attestation.json"), "utf8"));
  } catch (error) {
    return null;
  }
}

/**
 * Load a publisher's private key from the key folder, or create it.
 *
 * :param network: "portdesk" or "harborquote".
 * :param keyDir: The key folder.
 * :return: A promise of {privateKey, publicKeyJwk}.
 */
export async function publisherKey(network, keyDir = KEY_DIR) {
  const file = path.join(keyDir, `${network}.private.jwk.json`);
  let jwk;
  try {
    jwk = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    const pair = await webcrypto.subtle.generateKey(Attestation.KEY, true, ["sign", "verify"]);
    jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
    await mkdir(keyDir, { recursive: true, mode: 0o700 });
    await writeFile(file, `${JSON.stringify(jwk, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    console.log(`Created the ${network} publisher key ${path.relative(ROOT, file)} (git-ignored; keep it to keep the same publisher identity).`);
  }
  const privateKey = await webcrypto.subtle.importKey("jwk", jwk, Attestation.KEY, false, ["sign"]);
  const { crv, kty, x, y } = jwk;
  return { privateKey, publicKeyJwk: { crv, kty, x, y } };
}

/**
 * Sign one site folder, unless its attestation (or the one given) already covers it.
 *
 * :param options: {dir, network, sites: folder URLs it is served from, previous, keyDir}.
 * :return: A promise of {attestation, signed}: signed is false when the old one was kept.
 */
export async function signFolder({ dir, network, sites, previous, keyDir = KEY_DIR }) {
  const subjects = [];
  for (const file of [...SUBJECTS[network]].sort()) {
    subjects.push({ path: file, sha256: createHash("sha256").update(await readFile(path.join(dir, file))).digest("hex") });
  }
  const statement = {
    type: Attestation.TYPE,
    alg: "ES256",
    publisher: PUBLISHERS[network],
    origins: [...new Set(sites.map(site => new URL(site).origin))],
    sites,
  };
  const old = previous || await readAttestation(dir);
  const same = old && Digest.canonical({ ...statement, subjects }) === Digest.canonical(Object.fromEntries([...Object.keys(statement), "subjects"].map(key => [key, old[key]])));
  let attestation = old;
  if (!same || !(await Attestation.verifySignature(old, webcrypto.subtle)).ok) {
    const { privateKey, publicKeyJwk } = await publisherKey(network, keyDir);
    const unsigned = { ...statement, issuedAt: new Date().toISOString(), publicKeyJwk, keyFingerprint: Attestation.fingerprint(publicKeyJwk), subjects };
    const signature = await webcrypto.subtle.sign(Attestation.SIGNATURE, privateKey, new TextEncoder().encode(Digest.canonical(unsigned)));
    attestation = { ...unsigned, signature: Buffer.from(signature).toString("base64url") };
  }
  await writeFile(path.join(dir, "attestation.json"), `${JSON.stringify(attestation, null, 2)}\n`);
  return { attestation, signed: attestation !== old };
}

/**
 * Sign one folder and say what happened.
 *
 * :param options: As for signFolder.
 */
export async function signAndReport(options) {
  const { attestation, signed } = await signFolder(options);
  console.log(`${signed ? "signed" : "unchanged"} ${path.relative(ROOT, options.dir)}/attestation.json · ${attestation.subjects.length} files · ${attestation.keyFingerprint.slice(0, 23)}…`);
}

/**
 * Sign the requested source sites, or both by default.
 */
export async function signSources(sources = SOURCE_SITES) {
  for (const { folder, network, sites } of sources) {
    await signAndReport({ dir: path.join(ROOT, folder), network, sites });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await signSources();
}
