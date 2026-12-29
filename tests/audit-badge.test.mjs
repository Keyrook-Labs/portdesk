// oaw-audit's compliance badge (SVG, README Markdown, CLI) and the ?audit= permalink that
// PortDesk's Spec Auditor opens. WARN and FAIL come from real audits of broken copies of
// HarborQuote.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { badgeResults } from "../scripts/build-networks.mjs";
import { AuditorPanel } from "../site/auditor-panel.js";
import { Auditor } from "../tools/oaw-audit/auditor.mjs";
import { BADGE_COLORS, PORTDESK_URL, auditPermalink, auditTarget, badgeFile, badgeMarkdown, badgeResult, badgeSvg, escapeXml } from "../tools/oaw-audit/badge.mjs";
import { DirSource } from "../tools/oaw-audit/cli.mjs";
import { ROOT } from "./helpers.mjs";

const CLI = path.join(ROOT, "tools", "oaw-audit", "cli.mjs");
const PASS = Auditor.summarize(12, 0, 0);
const WARN = Auditor.summarize(11, 1, 0);
const FAIL = Auditor.summarize(11, 0, 1);
const IMAGE = `${PORTDESK_URL}badges/oaw-audit-100-pass.svg`;

// One broken copy of HarborQuote per status: no _headers warns C12, an edited runtime fails C04.
const BREAK = {
  WARN: dir => rm(path.join(dir, "_headers")),
  FAIL: dir => appendFile(path.join(dir, "runtime", "actions.js"), "\n// local patch\n"),
};

async function brokenCopy(t, status) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oaw-badge-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(path.join(ROOT, "peer"), dir, { recursive: true });
  await BREAK[status](dir);
  return dir;
}

async function cli(...args) {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [CLI, ...args], { cwd: ROOT });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test("a badge is a self-contained, deterministic SVG in the color of its result", () => {
  assert.deepEqual(BADGE_COLORS, { PASS: "#0B7048", WARN: "#A0601A", FAIL: "#B4322A" }, "emerald, amber, crimson");
  for (const [summary, text] of [[PASS, "100/100 PASS"], [WARN, "96/100 WARN"], [FAIL, "92/100 FAIL"]]) {
    const svg = badgeSvg(summary);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20" /);
    assert.ok(svg.endsWith("</svg>\n"));
    assert.ok(svg.includes(`<title>oaw-audit: ${text}</title>`), text);
    assert.ok(svg.includes(`aria-label="oaw-audit: ${text}"`));
    assert.ok(svg.includes(`>${text}</text>`));
    assert.ok(svg.includes(`fill="${BADGE_COLORS[summary.status]}"`), summary.status);
    for (const other of Object.values(BADGE_COLORS).filter(color => color !== BADGE_COLORS[summary.status])) {
      assert.ok(!svg.includes(other), `${summary.status} badge also uses ${other}`);
    }
    assert.doesNotMatch(svg, /href=|url\(|<script|<image|<foreignObject|@import/i, "no external or active content");
    assert.equal(badgeSvg({ summary, checks: [], generatedAt: new Date().toISOString() }), svg, "a report and its summary give the same bytes");
  }
});

test("real audits give PASS 100/100, WARN and FAIL badges", async t => {
  const audit = async folder => Auditor.audit(new DirSource(folder));
  const reports = [
    [await audit(path.join(ROOT, "peer")), "PASS", 100],
    [await audit(await brokenCopy(t, "WARN")), "WARN", 96],
    [await audit(await brokenCopy(t, "FAIL")), "FAIL", 92],
  ];
  for (const [report, status, score] of reports) {
    assert.deepEqual(badgeResult(report), { score, status });
    assert.ok(badgeSvg(report).includes(`>${score}/100 ${status}</text>`));
    assert.ok(badgeSvg(report).includes(`fill="${BADGE_COLORS[status]}"`));
    assert.equal(badgeFile(report), `oaw-audit-${score}-${status.toLowerCase()}.svg`);
    assert.ok(badgeMarkdown(report).startsWith(`![oaw-audit ${score}/100 ${status}](`));
  }
});

test("badge text is XML- and Markdown-escaped, and a result the auditor cannot give is refused", () => {
  assert.equal(escapeXml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  assert.equal(escapeXml("a\u0000b\u0001c\uD800d\uFFFFe ⚓ 😀"), "abcde ⚓ 😀", "characters XML forbids are dropped");
  const svg = badgeSvg(PASS, { label: `"><script>alert(1)</script> & co\u0007` });
  assert.doesNotMatch(svg, /<script|\u0007/);
  assert.ok(svg.includes("<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; co: 100/100 PASS</title>"));
  assert.doesNotMatch(svg.replace(/&(amp|lt|gt|quot|#39);/g, ""), /&/, "every ampersand starts an entity");

  const markdown = badgeMarkdown(PASS, { label: "a](https://evil.example) [b\n<img>" });
  assert.equal(markdown, `![a\\](https://evil.example) \\[b \\<img\\> 100/100 PASS](${IMAGE})`, "the label cannot close the image or open HTML");

  for (const bad of [null, {}, { score: 101, status: "PASS" }, { score: "100", status: "PASS" }, { score: 99.5, status: "WARN" }, { score: 100, status: "<b>" }, { score: 100, status: "toString" }]) {
    assert.throws(() => badgeSvg(bad), /A badge needs an oaw-audit result/, JSON.stringify(bad));
    assert.throws(() => badgeMarkdown(bad), /A badge needs an oaw-audit result/);
  }
});

test("the README snippet shows the hosted badge and links to a live re-audit", () => {
  assert.equal(badgeMarkdown(PASS, { target: "https://harborquote-peer.pages.dev/" }), `[![oaw-audit 100/100 PASS](${IMAGE})](https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/)`);
  // With no public address there is nothing to link to, and a bad one is never linked.
  for (const target of [null, "javascript:alert(1)", "http://example.org/", "site/"]) {
    assert.equal(badgeMarkdown(PASS, { target }), `![oaw-audit 100/100 PASS](${IMAGE})`, String(target));
  }
  // Characters that would end a Markdown link or add a query parameter are encoded.
  const target = "https://example.org/a(1)/b+c&d='e'*!%20/";
  const link = auditPermalink(target);
  assert.doesNotMatch(link.slice(link.indexOf("?")), /[()'*!&+]/);
  assert.equal(new URL(link).searchParams.get("audit"), target);
  assert.equal(new URL(auditPermalink("https://example.org/desk/?x=1#y")).searchParams.get("audit"), "https://example.org/desk/");
  assert.equal(auditPermalink("data:text/html,x"), null);
});

test("site/badges holds one image for every result the 12 checks can give", async () => {
  const results = badgeResults();
  assert.equal(results.length, 36);
  assert.deepEqual((await readdir(path.join(ROOT, "site", "badges"))).sort(), results.map(badgeFile).sort());
  for (const result of results) {
    assert.equal(await readFile(path.join(ROOT, "site", "badges", badgeFile(result)), "utf8"), badgeSvg(result), `run npm run build:networks to redraw ${badgeFile(result)}`);
  }
});

test("?audit= accepts https and http on this machine", () => {
  for (const [value, url] of [
    ["https://harborquote-peer.pages.dev/", "https://harborquote-peer.pages.dev/"],
    ["  HTTPS://Example.org  ", "https://example.org/"],
    ["https://keyrook-labs.github.io/portdesk/?a=1#seal", "https://keyrook-labs.github.io/portdesk/"],
    ["http://localhost:8081/harborquote", "http://localhost:8081/harborquote"],
    ["http://127.0.0.1:18504/", "http://127.0.0.1:18504/"],
    ["http://[::1]:8080/", "http://[::1]:8080/"],
  ]) {
    assert.deepEqual(auditTarget(value), { ok: true, url }, value);
  }
});

test("?audit= refuses script, data, file and other schemes, public http and malformed addresses", () => {
  for (const value of [
    "javascript:alert(1)", "JavaScript:alert(1)", " javascript://https://example.org/%0Aalert(1)", "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "ftp://example.org/", "ws://localhost:8081/",
    "blob:https://example.org/uuid", "about:blank", "chrome://settings", "vbscript:x",
    "http://example.org/", "http://192.168.1.10/", "http://0.0.0.0:8080/", "http://localhost.evil.example/", "http://127.0.0.1.evil.example/", "http://[::ffff:8.8.8.8]/",
    "//example.org/", "/portdesk/", "example.org", "https:example.org", "https://", "https://exa mple.org/", "https://example.org/\u0000",
    "https://user:secret@example.org/", "http://localhost@evil.example/", `https://example.org/${"a".repeat(2100)}`, "", "   ", null, undefined, 42,
  ]) {
    const result = auditTarget(value);
    assert.equal(result.ok, false, String(value));
    assert.ok(result.reason.length > 10);
    assert.equal(result.url, undefined);
    assert.equal(auditPermalink(value), null);
  }
});

test("the Spec Auditor reads ?audit= and shares what it found", () => {
  assert.equal(AuditorPanel.requested(""), null);
  assert.equal(AuditorPanel.requested("?probe=https://example.org/"), null);
  assert.deepEqual(AuditorPanel.requested("?audit=https://harborquote-peer.pages.dev/"), { ok: true, url: "https://harborquote-peer.pages.dev/" });
  assert.deepEqual(AuditorPanel.requested("?audit=http%3A%2F%2Flocalhost%3A8081%2F"), { ok: true, url: "http://localhost:8081/" });
  for (const search of ["?audit=", "?audit=javascript:alert(1)", "?audit=data%3Atext%2Fhtml%2Cx", "?audit=javascript:x&audit=https://example.org/"]) {
    assert.equal(AuditorPanel.requested(search).ok, false, search);
  }

  const here = "http://127.0.0.1:18504/";
  const hosted = AuditorPanel.share({ target: "https://harborquote-peer.pages.dev/", summary: PASS }, here);
  assert.equal(hosted.link, "https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/");
  assert.equal(hosted.markdown, `[![oaw-audit 100/100 PASS](${IMAGE})](${hosted.link})`);
  assert.equal(hosted.svg, badgeSvg(PASS));
  assert.equal(hosted.file, "oaw-audit-100-pass.svg");
  assert.equal(hosted.local, false);
  const local = AuditorPanel.share({ target: "http://localhost:8081/", summary: WARN }, here);
  assert.equal(local.link, "http://127.0.0.1:18504/?audit=http://localhost:8081/", "an address on this machine links to this desk");
  assert.equal(local.local, true);
  const plain = AuditorPanel.share({ target: "http://example.org/", summary: FAIL }, here);
  assert.equal(plain.link, null);
  assert.ok(plain.markdown.startsWith("![oaw-audit 92/100 FAIL]("));
});

test("the CLI prints the badge as Markdown with --badge and as SVG with --badge-svg", async t => {
  const folder = await cli("peer", "--badge");
  assert.equal(folder.code, 0, folder.stderr);
  assert.equal(folder.stdout, `![oaw-audit 100/100 PASS](${IMAGE})\n`, "stdout is only the snippet");
  assert.match(folder.stderr, /--audit-url/);

  const linked = await cli("peer", "--badge", "--audit-url", "https://harborquote-peer.pages.dev/");
  assert.equal(linked.code, 0, linked.stderr);
  assert.equal(linked.stdout, `[![oaw-audit 100/100 PASS](${IMAGE})](https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/)\n`);
  assert.equal(linked.stderr, "");

  const svg = await cli("peer", "--badge-svg");
  assert.equal(svg.code, 0, svg.stderr);
  assert.equal(svg.stdout, badgeSvg(PASS));

  const failing = await brokenCopy(t, "FAIL");
  const out = path.join(failing, "..", `${path.basename(failing)}.svg`);
  t.after(() => rm(out, { force: true }));
  const written = await cli(failing, "--badge-svg", "--out", out);
  assert.equal(written.code, 1, "a failing audit still writes its badge and exits 1");
  assert.equal(await readFile(out, "utf8"), badgeSvg(FAIL));

  const warning = await brokenCopy(t, "WARN");
  const lenient = await cli(warning, "--badge");
  assert.equal(lenient.code, 0);
  assert.ok(lenient.stdout.startsWith("![oaw-audit 96/100 WARN]("));
  assert.equal((await cli(warning, "--badge", "--strict")).code, 1);

  for (const value of ["javascript:alert(1)", "http://example.org/"]) {
    const refused = await cli("peer", "--badge", "--audit-url", value);
    assert.equal(refused.code, 2, value);
    assert.equal(refused.stdout, "");
    assert.match(refused.stderr, /--audit-url: /);
  }
  assert.equal((await cli("peer", "--badge", "--audit-url")).code, 2);
  assert.match((await cli("--help")).stdout, /--badge \| --badge-svg\] \[--audit-url URL\]/);
});

test("the CLI links a badge for a served site to that site", async t => {
  const server = http.createServer(async (request, response) => {
    const rel = decodeURIComponent(new URL(request.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
    try {
      const body = await readFile(path.join(ROOT, "peer", rel));
      response.writeHead(200, { "Access-Control-Allow-Origin": "*" });
      response.end(body);
    } catch (error) {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/`;
  const served = await cli(`${base}harborquote`, "--badge");
  assert.equal(served.code, 0, served.stderr);
  assert.equal(served.stdout, `[![oaw-audit 100/100 PASS](${IMAGE})](https://keyrook-labs.github.io/portdesk/?audit=${base})\n`);
  assert.match(served.stderr, /on this machine/);
});
