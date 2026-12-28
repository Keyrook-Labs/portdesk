// The publisher attestations: every listed agent file matches its SHA-256, the ECDSA P-256
// signature verifies with crypto.subtle.verify (with this file's own canonical JSON, not the
// signer's), the hosted builds name their published addresses, and no private key material
// is anywhere in the repository.
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Attestation } from "../site/attestation.js";
import { signFolder } from "../scripts/sign-attestations.mjs";
import { Auditor } from "../tools/oaw-audit/auditor.mjs";
import { ROOT } from "./helpers.mjs";

const subtle = webcrypto.subtle;
const FOLDERS = { "site": "portdesk", "peer": "harborquote", "docs": "portdesk", "docs/peer": "harborquote" };

const read = rel => readFile(path.join(ROOT, rel));
const readAttestation = async folder => JSON.parse(await read(`${folder}/attestation.json`));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Canonical JSON written out again here, so a bug in the signer's cannot hide itself.
function canonical(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function signatureVerifies(attestation) {
  const { signature, ...payload } = attestation;
  const key = await subtle.importKey("jwk", attestation.publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature, "base64url"), Buffer.from(canonical(payload)));
}

test("every attestation lists the agent files, matches their SHA-256 and has a valid ECDSA P-256 signature", async () => {
  for (const [folder, network] of Object.entries(FOLDERS)) {
    const attestation = await readAttestation(folder);
    assert.equal(attestation.type, "agentify-dom/attestation/v1", folder);
    assert.equal(attestation.alg, "ES256");
    assert.deepEqual(Object.keys(attestation.publicKeyJwk).sort(), ["crv", "kty", "x", "y"], `${folder}: public key only`);
    assert.equal(attestation.keyFingerprint, `sha256:${sha256(canonical(attestation.publicKeyJwk))}`);
    const listed = attestation.subjects.map(subject => subject.path);
    for (const required of ["agent-manifest.json", `${network}.network.json`, `${network}.hocon`, "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", "bridge/agent-manifest.json", "bridge/bridge-actions.js", "site-actions.js"]) {
      assert.ok(listed.includes(required), `${folder}: ${required} is not attested`);
    }
    for (const subject of attestation.subjects) {
      assert.equal(sha256(await read(`${folder}/${subject.path}`)), subject.sha256, `${folder}/${subject.path} changed: run npm run sign (site, peer) or npm run build:pages (docs)`);
    }
    assert.equal(await signatureVerifies(attestation), true, `${folder}: signature`);
    assert.equal(await signatureVerifies({ ...attestation, origins: ["https://example.org"] }), false, `${folder}: origins are signed`);
    assert.ok(!(await read(`${folder}/attestation.json`)).includes('"d"'), `${folder}: a private key member`);
  }
});

test("the hosted builds bind their published addresses", async () => {
  const portdesk = await readAttestation("docs");
  assert.deepEqual(portdesk.origins, ["https://keyrook-labs.github.io"]);
  assert.deepEqual(portdesk.sites, ["https://keyrook-labs.github.io/portdesk/"]);
  const harborquote = await readAttestation("docs/peer");
  assert.ok(harborquote.origins.includes("https://harborquote-peer.pages.dev"));
  assert.ok(harborquote.sites.includes("https://harborquote-peer.pages.dev/"));
  // peer/ can be deployed to HarborQuote's origin as it is.
  assert.ok((await readAttestation("peer")).origins.includes("https://harborquote-peer.pages.dev"));
  for (const folder of ["docs", "docs/peer"]) {
    assert.ok((await readAttestation(folder)).origins.every(origin => origin.startsWith("https://")), `${folder}: no loopback origin in a hosted build`);
  }
});

test("every module a shared bridge action runs is attested", async () => {
  for (const [folder, network] of Object.entries(FOLDERS)) {
    const listed = new Set((await readAttestation(folder)).subjects.map(subject => subject.path));
    const seen = new Set();
    const queue = ["bridge/bridge-actions.js"];
    while (queue.length) {
      const file = queue.pop();
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      for (const [, target] of (await readFile(path.join(ROOT, folder, file), "utf8")).matchAll(/^import\s[^"']*["'](\.{1,2}\/[^"']+)["']/gm)) {
        queue.push(path.posix.join(path.posix.dirname(file), target));
      }
    }
    assert.ok(seen.size > 3, `${network}: the bridge imports its engine`);
    for (const file of seen) {
      assert.ok(listed.has(file), `${folder}: the bridge runs ${file}, which is not attested`);
    }
  }
});

test("the pill's check: verified here, amber on another origin, failed on any change", async () => {
  const attestation = await readAttestation("docs");
  const fromDocs = async rel => read(`docs/${rel}`);
  const check = (options = {}, statement = attestation) => Attestation.verify(statement, { origin: "https://keyrook-labs.github.io", read: fromDocs, subtle, ...options });
  assert.equal((await check()).state, "verified");
  assert.equal((await check({ origin: "https://example.org" })).state, "other-origin");
  const edited = await check({ read: async rel => (rel === "customs-data.js" ? Buffer.concat([await fromDocs(rel), Buffer.from("// edit\n")]) : fromDocs(rel)) });
  assert.deepEqual([edited.state, edited.reason], ["failed", "Changed since signing: customs-data.js."]);
  assert.equal((await check({ read: async rel => (rel === "links.json" ? null : fromDocs(rel)) })).state, "unchecked");
  assert.equal((await check({}, { ...attestation, publisher: { name: "Someone else" } })).state, "failed");
  const otherKey = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", otherKey.publicKey);
  assert.match((await check({}, { ...attestation, publicKeyJwk: jwk })).reason, /fingerprint/);
  assert.equal((await check({}, { type: "something-else" })).state, "failed");
});

test("both sites ship the same verifier", async () => {
  assert.equal(await readFile(path.join(ROOT, "peer", "attestation.js"), "utf8"), await readFile(path.join(ROOT, "site", "attestation.js"), "utf8"), "copy site/attestation.js to peer/");
});

test("signing keeps an unchanged attestation byte for byte, and the private key stays in the key folder", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "attest-"));
  try {
    const dir = path.join(work, "peer");
    const keyDir = path.join(work, "keys");
    await cp(path.join(ROOT, "peer"), dir, { recursive: true });
    await rm(path.join(dir, "attestation.json"));
    const options = { dir, network: "harborquote", sites: ["https://harborquote-peer.pages.dev/"], keyDir };
    assert.equal((await signFolder(options)).signed, true);
    const first = await readFile(path.join(dir, "attestation.json"), "utf8");
    assert.equal((await signFolder(options)).signed, false);
    assert.equal(await readFile(path.join(dir, "attestation.json"), "utf8"), first);
    assert.equal(await signatureVerifies(JSON.parse(first)), true);
    // A changed file is signed again, with the same publisher key.
    await writeFile(path.join(dir, "links.json"), '{"version":1,"networks":{}}\n');
    const again = await signFolder(options);
    assert.equal(again.signed, true);
    assert.equal(again.attestation.keyFingerprint, JSON.parse(first).keyFingerprint);
    assert.equal(await signatureVerifies(again.attestation), true);
    const keyFile = path.join(keyDir, "harborquote.private.jwk.json");
    assert.ok(JSON.parse(await readFile(keyFile, "utf8")).d, "the private key is in the key folder");
    assert.equal((await stat(keyFile)).mode & 0o777, 0o600);
    for (const file of await readdir(dir, { recursive: true })) {
      if (file.endsWith(".json")) {
        assert.ok(!(await readFile(path.join(dir, file), "utf8")).includes('"d"'), file);
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("no private key is anywhere in the repository, and the key folder is ignored", async () => {
  const patterns = Auditor.SECRET_PATTERNS.filter(([label]) => /private key/i.test(label));
  assert.equal(patterns.length, 2, "PEM blocks and private JWKs");
  const skip = new Set([".git", "node_modules", ".keys", ".tmp", ".wrangler"]);
  let scanned = 0;
  const walk = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) {
          await walk(full);
        }
        continue;
      }
      assert.ok(!/\.(pem|key|p12|pfx)$/i.test(entry.name), `${full} looks like a key file`);
      const text = await readFile(full, "utf8");
      scanned += 1;
      for (const [label, pattern] of patterns) {
        assert.ok(!pattern.test(text), `${path.relative(ROOT, full)} contains a ${label}`);
      }
    }
  };
  await walk(ROOT);
  assert.ok(scanned > 300, `scanned only ${scanned} files`);
  assert.match(await readFile(path.join(ROOT, ".gitignore"), "utf8"), /^\.keys\/$/m);
});
