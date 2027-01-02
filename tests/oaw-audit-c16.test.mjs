import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Auditor, meshToMarkdown } from "../tools/oaw-audit/auditor.mjs";
import { DirSource } from "../tools/oaw-audit/cli.mjs";
import { ROOT, readJson } from "./helpers.mjs";

const c16 = report => report.checks.find(check => check.id === "C16");
const findingsText = check => check.findings.map(item => `${item.level}: ${item.text}`).join("\n");

async function copyPeer(t, mutate) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oaw-c16-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(path.join(ROOT, "peer"), dir, { recursive: true });
  if (mutate) await mutate(dir);
  return dir;
}

test("C16 verifies ECDSA P-256 publisher attestations on PortDesk and HarborQuote", async () => {
  for (const folder of ["site", "peer"]) {
    const report = await Auditor.audit(new DirSource(path.join(ROOT, folder)));
    const check = c16(report);
    assert.equal(check.status, "PASS", `${folder}: ${findingsText(check)}`);
    assert.match(findingsText(check), /ECDSA P-256 publisher signature verified/);
  }
});

test("C16 warns gracefully when attestation.json is absent (optional MVP 0.3 extension)", async t => {
  const dir = await copyPeer(t, d => rm(path.join(d, "attestation.json")));
  const check = c16(await Auditor.audit(new DirSource(dir)));
  assert.equal(check.status, "WARN");
  assert.match(findingsText(check), /No attestation\.json published/);
  assert.match(findingsText(check), /optional cryptographic extension/);
});

test("C16 fails on 1-byte subject tamper, corrupted ECDSA signature, and fingerprint mismatch", async t => {
  // 1. 1-byte tamper in attested agent-manifest.json
  const tampered = await copyPeer(t, async d => {
    const file = path.join(d, "agent-manifest.json");
    await writeFile(file, `${await readFile(file, "utf8")} `);
  });
  const checkTampered = c16(await Auditor.audit(new DirSource(tampered)));
  assert.equal(checkTampered.status, "FAIL");
  assert.match(findingsText(checkTampered), /Attested SHA-256 mismatch.*agent-manifest\.json/);

  // 2. Corrupted ECDSA signature
  const badSig = await copyPeer(t, async d => {
    const file = path.join(d, "attestation.json");
    const att = JSON.parse(await readFile(file, "utf8"));
    att.signature = `${att.signature[0] === "A" ? "B" : "A"}${att.signature.slice(1)}`;
    await writeFile(file, JSON.stringify(att, null, 2));
  });
  const checkBadSig = c16(await Auditor.audit(new DirSource(badSig)));
  assert.equal(checkBadSig.status, "FAIL");
  assert.match(findingsText(checkBadSig), /ECDSA P-256 signature.*failed verification/);

  // 3. Key fingerprint mismatch
  const badFp = await copyPeer(t, async d => {
    const file = path.join(d, "attestation.json");
    const att = JSON.parse(await readFile(file, "utf8"));
    att.keyFingerprint = `sha256:${"0".repeat(64)}`;
    await writeFile(file, JSON.stringify(att, null, 2));
  });
  const checkBadFp = c16(await Auditor.audit(new DirSource(badFp)));
  assert.equal(checkBadFp.status, "FAIL");
  assert.match(findingsText(checkBadFp), /keyFingerprint does not match/);
});

test("C16 rejects cross-origin HTTPS attestation replay while allowing exact origin match", async () => {
  const peerDir = new DirSource(path.join(ROOT, "peer"));
  const read = rel => peerDir.read(rel);
  const bytes = rel => peerDir.bytes(rel);

  // Exact bound HTTPS origin passes C16.
  const legit = await Auditor.audit({ kind: "url", base: "https://harborquote-peer.pages.dev/", label: "https://harborquote-peer.pages.dev/", headers: new Map(), read, bytes, list: async () => null });
  assert.equal(c16(legit).status, "PASS", findingsText(c16(legit)));

  // Replaying the same signed files on another HTTPS origin fails C16.
  const replay = await Auditor.audit({ kind: "url", base: "https://spoofed-freight.example/", label: "https://spoofed-freight.example/", headers: new Map(), read, bytes, list: async () => null });
  assert.equal(c16(replay).status, "FAIL");
  assert.match(findingsText(c16(replay)), /cross-origin replay rejected/);
});

const PORTDESK = "https://keyrook-labs.github.io/portdesk/";
const BEACONGRID = "https://keyrook-labs.github.io/beacongrid/";

async function portDeskMesh({ back = PORTDESK + "portdesk", mode = "closed", offline = false, broken = false } = {}) {
  const docsDir = new DirSource(path.join(ROOT, "docs"));
  const peerManifest = await readJson("peer/agent-manifest.json");
  const fetch = async (url, init) => {
    assert.equal(init.credentials, "omit");
    if (url.href.startsWith(PORTDESK)) {
      const data = await docsDir.bytes(url.href.slice(PORTDESK.length));
      return data ? new Response(data, { headers: { "Access-Control-Allow-Origin": "*" } }) : new Response(null, { status: 404 });
    }
    if (url.href === BEACONGRID + "agent-manifest.json" && !offline) {
      return Response.json({
        brand: "BeaconGrid Discovery Agent", peer_policy: { mode }, allowed_peers: [new URL(PORTDESK).origin],
        networks: [{ name: "beacongrid", front_man: "registry", hocon: "./beacongrid.network.json" }],
      });
    }
    if (url.href === BEACONGRID + "beacongrid.network.json" && !broken) {
      return Response.json({ tools: [{ name: "registry", tools: [back] }, { name: "orphan", tools: [PORTDESK + "portdesk"] }] });
    }
    if (url.href === "https://harborquote-peer.pages.dev/agent-manifest.json") return Response.json(peerManifest);
    if (url.href === "https://harborquote-peer.pages.dev/harborquote.network.json") return Response.json(await readJson("peer/harborquote.network.json"));
    if (url.href === "https://mnbvcxzz1375.github.io/clearremit-desk/agent-manifest.json" ||
        url.href === "https://tariffbeacon-rules-peer.pinnaclefi-app.workers.dev/agent-manifest.json") {
      return Response.json({ peer_policy: { mode: "closed" }, allowed_peers: ["https://elsewhere.example"], actions: { bridge: "./bridge/action-bridge.html" } });
    }
    return new Response(null, { status: 404 });
  };
  return Auditor.auditMesh(PORTDESK, { fetch });
}

test("PortDesk ↔ BeaconGrid is mutual and the closed four-site partner mesh passes with two one-way peers", async () => {
  const mesh = await portDeskMesh();
  assert.equal(mesh.root.summary.status, "PASS");
  assert.deepEqual([mesh.totalPeers, mesh.reachableCount, mesh.mutualCount, mesh.providerCount, mesh.verdict], [4, 4, 1, 1, "PASS"]);
  assert.deepEqual(mesh.edges.map(edge => [edge.name, edge.reciprocity, edge.verdict]), [
    ["HarborQuote Freight Desk", "provider", "PASS"],
    ["BeaconGrid Trust Registry", "mutual", "PASS"],
    ["ClearRemit Desk", "one-way", "PASS"],
    ["TariffBeacon Rules Authority", "one-way", "PASS"],
  ]);
  const md = meshToMarkdown(mesh);
  assert.ok(md.includes("**PASS** · 4/4 reachable · 1 mutual · 1 provider"));
  assert.ok(md.includes(`| ${PORTDESK} → ${BEACONGRID} | reachable | closed | mutual |`));
});

test("a shared allowlist origin, a sibling link and an orphan return tool cannot establish reciprocity", async () => {
  const mesh = await portDeskMesh({ back: "https://keyrook-labs.github.io/other/portdesk" });
  assert.equal(mesh.mutualCount, 0);
  assert.equal(mesh.edges.find(edge => edge.toBase === BEACONGRID).reciprocity, "one-way");
  assert.equal(mesh.verdict, "PASS");
});

test("open or unknown policy, unavailable manifests and unverifiable networks still warn on a passing root", async () => {
  for (const options of [{ mode: "open" }, { mode: "invalid" }, { offline: true }, { broken: true }]) {
    const mesh = await portDeskMesh(options);
    assert.equal(mesh.verdict, "WARN", JSON.stringify(options));
    const edge = mesh.edges.find(edge => edge.toBase === BEACONGRID);
    assert.equal(edge.verdict, "WARN");
    assert.equal(edge.status, options.offline ? "unreachable" : "reachable");
    if (options.mode) assert.equal(edge.reciprocity, "mutual");
  }
});
