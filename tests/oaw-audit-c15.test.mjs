import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { AUDITOR_VERSION, Auditor, meshToMarkdown } from "../tools/oaw-audit/auditor.mjs";
import { DirSource, main } from "../tools/oaw-audit/cli.mjs";
import { ROOT, readJson } from "./helpers.mjs";

const MANIFEST = "agent-manifest.json";
const NETWORK = "harborquote.network.json";
const c15 = report => report.checks.find(check => check.id === "C15");
const findings = check => check.findings.map(item => item.text).join("\n");

async function fixture(change) {
  const files = {};
  for (const rel of [MANIFEST, NETWORK, "links.json"]) files[rel] = await readJson(`peer/${rel}`);
  change(files[MANIFEST], files[NETWORK], files["links.json"]);
  const dir = new DirSource(path.join(ROOT, "peer"));
  dir.read = rel => Object.hasOwn(files, rel) ? JSON.stringify(files[rel]) : DirSource.prototype.read.call(dir, rel);
  return c15(await Auditor.audit(dir));
}

function front(manifest, network) {
  return network.tools.find(agent => agent.name === manifest.networks[0].front_man);
}

test("C15 rejects duplicate network agent names (PR #417)", async () => {
  const result = await fixture((manifest, network) => network.tools.push({ ...front(manifest, network) }));
  assert.equal(result.status, "FAIL");
  assert.match(findings(result), /Duplicate agent name "harborquote_desk".*#417/);
});

test("C15 rejects a missing front_man binding (PR #419)", async () => {
  for (const invalid of [undefined, "missing_agent"]) {
    const result = await fixture(manifest => { manifest.networks[0].front_man = invalid; });
    assert.equal(result.status, "FAIL");
    assert.match(findings(result), /front_man.*does not match a declared agent.*#419/);
  }
  const result = await fixture(manifest => { manifest.front_man = "missing_agent"; });
  assert.equal(result.status, "FAIL");
});

test("C15 rejects invalid refs and accepts identifiers, HTTPS, loopback HTTP and MCP descriptors (PR #421)", async () => {
  const invalid = ["javascript:alert(1)", "http://evil.example/tool", "https:///broken", "tool\n", { url: "http://evil.example/mcp" }, null, 42, {}];
  const result = await fixture((manifest, network) => front(manifest, network).tools.push(...invalid));
  assert.equal(result.status, "FAIL");
  assert.equal(result.findings.filter(item => item.text.includes("#421")).length, invalid.length);
  assert.match(findings(result), /javascript:alert\(1\)/);
  assert.match(findings(result), /http:\/\/evil\.example\/tool/);
  const valid = await fixture((manifest, network) => front(manifest, network).tools.push("tool.name-1", "https://peer.example/desk", "http://localhost:8080/desk",
    "http://127.0.0.1:8080/desk", { type: "mcp", name: "toolbox" }, { url: "https://peer.example/mcp" }));
  assert.equal(valid.status, "PASS");
});

test("C15 reports malformed, insecure and repeated partner declarations in both files", async () => {
  const result = await fixture((manifest, network, links) => {
    manifest.allowed_peers = ["https://peer.example", "https://PEER.example:443/", "http://evil.example", "https://"];
    links.networks.harborquote = { first: "https://bound.example/peer", repeat: "https://BOUND.example:443/peer", invalid: "ftp://bound.example/peer" };
  });
  assert.equal(result.status, "FAIL");
  assert.match(findings(result), /allowed_peers\[1\] repeats partner https:\/\/peer\.example/);
  assert.match(findings(result), /allowed_peers\[2\].*http:\/\/evil\.example/);
  assert.match(findings(result), /allowed_peers\[3\].*"https:\/\/"/);
  assert.match(findings(result), /links\.json.*repeat repeats partner https:\/\/bound\.example\/peer/);
  assert.match(findings(result), /links\.json.*invalid.*ftp:\/\/bound\.example\/peer/);
});

test("C15 passes on PortDesk and HarborQuote with a single integrity summary", async () => {
  for (const [folder, originCount] of [["site", 4], ["peer", 0]]) {
    const result = c15(await Auditor.audit(new DirSource(path.join(ROOT, folder))));
    assert.equal(result.status, "PASS", folder);
    assert.equal(result.findings.length, 1);
    assert.match(findings(result), new RegExp(`unique agent.*front_man .* bound, .* valid tool reference.*${originCount} partner origin`));
  }
});

const ROOT_URL = "https://root.example/desk/";
const ROOT_ORIGIN = new URL(ROOT_URL).origin;

async function mockMesh({ extra = [], onlyMutual = false } = {}) {
  const manifest = await readJson(`peer/${MANIFEST}`);
  const network = await readJson(`peer/${NETWORK}`);
  const to = "https://mutual.example/freight/quotes";
  const oneWay = "https://one-way.example/agent-manifest.json";
  manifest.allowed_peers = ["https://mutual.example"];
  front(manifest, network).tools.push("specialist");
  network.tools.push({ name: "specialist", tools: [manifest.networks[0].front_man, to] });
  network.tools.push({ name: "orphan", tools: ["https://orphan.example/desk"] });
  network.link_labels = { [to]: "Freight quotes" };
  const links = { self: ROOT_URL, local: "http://127.0.0.1:8081/harborquote" };
  if (!onlyMutual) {
    Object.assign(links, { outbound: oneWay, blocked: "https://blocked.example/", down: "https://down.example/" });
  }
  for (const [index, url] of extra.entries()) links[`extra${index}`] = url;
  const overrides = { [MANIFEST]: manifest, [NETWORK]: network, "links.json": { version: 1, networks: { harborquote: links } } };
  const seen = [];
  const fetch = async (url, init) => {
    assert.equal(init.credentials, "omit");
    seen.push(url.href);
    if (url.origin === ROOT_ORIGIN && url.pathname.startsWith("/desk/")) {
      const rel = url.pathname.slice("/desk/".length);
      if (Object.hasOwn(overrides, rel)) return Response.json(overrides[rel]);
      try {
        return new Response(await readFile(path.join(ROOT, "peer", rel)));
      } catch {
        return new Response(null, { status: 404 });
      }
    }
    if (url.href === `https://mutual.example/freight/${MANIFEST}`) {
      return Response.json({ brand: "Mutual Freight", peer_policy: { mode: "closed" }, allowed_peers: [] });
    }
    if (url.href === "https://mutual.example/freight/links.json") {
      return Response.json({ networks: { quotes: { return: ROOT_URL } } });
    }
    if (url.href === oneWay) return Response.json({ brand: "Outbound", peer_policy: { mode: "open" }, allowed_peers: [] });
    if (url.hostname === "blocked.example") return { ok: false, type: "opaque" };
    if (url.hostname === "down.example") throw new TypeError("fetch failed");
    return new Response(null, { status: 404 });
  };
  return { fetch, seen, to };
}

test("auditMesh discovers directed partners and records mutual, one-way, CORS-blocked and unreachable edges", async () => {
  const { fetch, seen, to } = await mockMesh();
  const mesh = await Auditor.auditMesh(`${ROOT_URL}${NETWORK}`, { fetch });
  assert.equal(mesh.auditorVersion, AUDITOR_VERSION);
  assert.equal(mesh.root.target, ROOT_URL);
  assert.equal(c15(mesh.root).status, "PASS");
  assert.deepEqual([mesh.totalPeers, mesh.reachableCount, mesh.mutualCount, mesh.verdict], [4, 2, 1, "FAIL"]);
  const byOrigin = new Map(mesh.edges.map(edge => [edge.toOrigin, edge]));
  assert.deepEqual(byOrigin.get("https://mutual.example"), {
    from: ROOT_URL, to, toBase: "https://mutual.example/freight/", toOrigin: "https://mutual.example",
    status: "reachable", verdict: "PASS", peerPolicy: "closed",
    reciprocity: "mutual", name: "Freight quotes", reason: "The partner declares a return to the audited site.",
  });
  assert.equal(byOrigin.get("https://one-way.example").reciprocity, "one-way");
  assert.equal(byOrigin.get("https://one-way.example").peerPolicy, "open");
  assert.equal(byOrigin.get("https://blocked.example").status, "cors-blocked");
  assert.equal(byOrigin.get("https://blocked.example").reciprocity, "unknown");
  assert.equal(byOrigin.get("https://down.example").status, "unreachable");
  assert.ok(seen.includes(`https://mutual.example/freight/${MANIFEST}`), "a network URL can resolve to a subdirectory manifest");
  assert.ok(!seen.some(url => url.includes("orphan.example") || url.includes("127.0.0.1")), "never probe unreachable tool origins or loopback partners");
});

test("auditMesh deduplicates site aliases, skips self and keeps siblings on the same host", async () => {
  const { fetch, seen } = await mockMesh({ extra: [
    ROOT_URL + "harborquote", ROOT_URL + MANIFEST, ROOT_URL.slice(0, -1),
    "https://ROOT.example:443/other/desk?query=1#hash", "https://root.example/other/",
    "https://root.example/other/desk.network.json", "https://root.example/another/desk",
  ] });
  const mesh = await Auditor.auditMesh(ROOT_URL + MANIFEST, { fetch });
  const siblings = mesh.edges.filter(edge => edge.toOrigin === ROOT_ORIGIN);
  assert.deepEqual(siblings.map(edge => edge.toBase), ["https://root.example/other/", "https://root.example/another/"]);
  assert.equal(seen.filter(url => url === "https://root.example/other/agent-manifest.json").length, 1);
  assert.ok(!seen.includes(ROOT_ORIGIN + "/agent-manifest.json"), "no unrelated origin fallback");
});

test("auditMesh caps the probe at eight origins and honors a smaller limit", async () => {
  const extra = Array.from({ length: 10 }, (_, index) => `https://extra${index}.example/`);
  const { fetch, seen } = await mockMesh({ extra });
  const mesh = await Auditor.auditMesh(ROOT_URL, { fetch, maxPeers: 12 });
  assert.equal(mesh.edges.length, 8);
  assert.equal(new Set(seen.map(url => new URL(url).origin)).size, 9, "eight peer origins plus the root");
  const smaller = await Auditor.auditMesh(ROOT_URL, { fetch, maxPeers: 2 });
  assert.equal(smaller.totalPeers, 2);
});

test("meshToMarkdown writes the matrix, the verdict and an empty-state message", async () => {
  const { fetch } = await mockMesh({ onlyMutual: true });
  const mesh = await Auditor.auditMesh(ROOT_URL, { fetch });
  const markdown = meshToMarkdown(mesh);
  assert.match(markdown, /^# Directed Partner Mesh Matrix/);
  assert.match(markdown, /\| Site A → Site B \| Status \| Peer Policy \| Reciprocity \|/);
  assert.match(markdown, /\| https:\/\/root\.example\/desk\/ → https:\/\/mutual\.example\/freight\/ \| reachable \| closed \| mutual \|/);
  assert.match(markdown, /1\/1 reachable · 1 mutual/);
  assert.match(meshToMarkdown({ ...mesh, totalPeers: 0, reachableCount: 0, mutualCount: 0, edges: [] }), /No HTTPS partner sites probed/);
});

test("the CLI serves the mesh in text, JSON and both Markdown flag forms", async t => {
  const dir = new DirSource(path.join(ROOT, "peer"));
  const server = http.createServer(async (request, response) => {
    const bytes = await dir.bytes(request.url.slice(1));
    response.writeHead(bytes ? 200 : 404, { "Access-Control-Allow-Origin": "*" });
    response.end(bytes ? Buffer.from(bytes) : undefined);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const target = `http://127.0.0.1:${server.address().port}/`;
  const stdout = t.mock.method(process.stdout, "write", () => true);
  for (const format of [[], ["--json"], ["--markdown"], ["--md"]]) {
    assert.equal(await main(["--mesh", target, ...format]), 0);
    const output = stdout.mock.calls.at(-1).arguments[0];
    if (format[0] === "--json") {
      const report = JSON.parse(output);
      assert.equal(report.root.summary.total, 17);
      assert.deepEqual(report.edges, []);
      assert.equal(report.verdict, "PASS");
    } else {
      assert.match(output, /^#? ?Directed Partner Mesh Matrix/);
    }
  }
});
