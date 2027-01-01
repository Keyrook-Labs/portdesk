// The Clearance & Privacy Audit: a Markdown report built from a verified certificate. It
// must hold no private ledger value and let nothing in a certificate act as Markdown.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ClearanceDesk } from "../site/app.js";
import { Attestation } from "../site/attestation.js";
import { ClearanceAudit } from "../site/clearance-audit.js";
import { Digest } from "../site/digest.js";
import { SealTamper } from "../site/seal-tamper.js";
import { CustomsSeal, exportCertificateBundle } from "../site/seal.js";
import { SlyGuard } from "../site/sly-guard.js";
import { ROOT, fixedClock, quoteFor, readJson, readyToSeal } from "./helpers.mjs";

const subtle = webcrypto.subtle;
const PRIVATE = { taxId: "VN-TAX-0399517", minMarginPct: 17.5, unitCosts: { "SHRIMP-1620": 73.17, "TUNA-LOIN-YF": 158.41 } };
const LIVE = { source: "live", date: "2026-03-09", rates: { USD: 1, EUR: 0.9, JPY: 150, GBP: 0.8, SGD: 1.3 }, reason: null };
const NOW = new Date("2026-03-10T02:00:00.000Z");
const ORIGIN = "http://127.0.0.1:8080";

const readSite = async rel => new Uint8Array(await readFile(path.join(ROOT, "site", rel)));

async function sealedDesk({ corridor, declarant = "Nguyen Thi Lan" } = {}) {
  const desk = new ClearanceDesk({ clock: fixedClock, subtle });
  assert.equal(desk.updateVault(PRIVATE).ok, true);
  if (corridor) {
    desk.loadCorridor(corridor);
  }
  const preview = readyToSeal(desk);
  const receipt = await desk.sealCustomsFiling({ expectedVersion: preview.version, expectedTotalPayableUsd: preview.totalPayableUsd, declarantName: declarant, acknowledgeMarginWarning: true });
  assert.equal(receipt.ok, true, receipt.reason);
  return { desk, bundle: await exportCertificateBundle(desk.sealed, subtle) };
}

const audit = (desk, bundle, options = {}) => ClearanceAudit.build({ bundle, desk, fx: LIVE, now: NOW, subtle, ...options });

// A certificate from someone else: any manifest and filing ID, signed with their own key.
async function foreignBundle(manifest, filingId) {
  const key = await CustomsSeal.createKey(subtle);
  const payload = { algorithm: "ECDSA-P256-SHA256", filingId, manifestDigest: Digest.sha256Hex(Digest.canonical(manifest)), signedAt: "2026-03-01T00:00:00.000Z", publicKey: key.publicJwk };
  const signature = await subtle.sign(CustomsSeal.SIGN, key.privateKey, new TextEncoder().encode(Digest.canonical(payload)));
  return { format: CustomsSeal.BUNDLE_FORMAT, certificate: { ...payload, signature: CustomsSeal.base64url(signature) }, manifest };
}

test("the audit of a sealed filing carries the corridor, HS lines, saving, currency, quote and proofs", async () => {
  const { desk, bundle } = await sealedDesk();
  const attestation = await readJson("site/attestation.json");
  const publisher = await ClearanceAudit.publisher(attestation, { origin: ORIGIN, read: readSite, subtle });
  const result = await audit(desk, bundle, { publisher });
  assert.equal(result.ok, true, result.reason);
  const { filingId, manifestDigest, publicKey } = bundle.certificate;
  assert.equal(result.filename, `${filingId}-clearance-audit.md`);
  const md = result.markdown;
  for (const expected of [
    `# Clearance & privacy audit · ${filingId}`,
    "| Corridor | VNCLI → NLRTM (Rotterdam), European Union (Netherlands) |",
    "| Incoterm 2020 | CIF |",
    "| Trade agreement | EVFTA claimed (EUR.1 / REX) |",
    "| Declarant | `Nguyen Thi Lan` |",
    "| 0306.17 | SHRIMP-1620 | Frozen whiteleg shrimp, peeled & deveined, 16/20 ct | 1,200 | $117,600.00 |",
    "| 0304.87 | TUNA-LOIN-YF |",
    "## FTA saving vs MFN",
    "Claiming EVFTA (EUR.1 / REX) saves ",
    "EUR at 1 USD = 0.9 EUR. Rate badge: `Live ECB rates · 2026-03-09`.",
    "## HarborQuote voyage & Incoterm quote",
    `| Quote | ${desk.publicQuote(desk.filing.freightQuote).quoteId}, token digest verified |`,
    "| Freight total | $6,590.00 |",
    "| FOB | $345.00 |",
    "| **CIF** (filed) | ",
    "| DDP | ",
    "**0 private fields leaked into this report.**",
    `| SHA-256 manifest digest | \`${manifestDigest}\` |`,
    `| ECDSA P-256 seal key fingerprint | \`${Attestation.fingerprint(publicKey)}\` |`,
    `| ECDSA P-256 publisher fingerprint | \`${attestation.keyFingerprint}\` |`,
    "| Publisher attestation | verified in this browser: signature, files and origin |",
  ]) {
    assert.ok(md.includes(expected), `missing: ${expected}\n${md}`);
  }
  // The saving stated is the engine's own.
  const eur = cents => `€${(Math.round(cents * 0.9) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} EUR`;
  assert.ok(md.includes(eur(bundle.manifest.totals.totalPayableCents)), "exporter pays, converted");
});

test("an older seal with ocean ports and an air quote keeps the signed ports and flags the discrepancy", async () => {
  const desk = new ClearanceDesk({ clock: fixedClock });
  desk.addOrUpdateCargo({ freightQuoteToken: quoteFor(desk, "AIR").quoteToken });
  const manifest = desk.publicManifest("Demo Declarant");
  manifest.lane = { origin: "VNCLI", destination: "NLRTM", country: "EU" };
  const result = await audit(desk, await foreignBundle(manifest, "PD-20260301-AAAAAA"));
  assert.equal(result.ok, true, result.reason);
  assert.match(result.markdown, /Corridor \| VNCLI → NLRTM/);
  assert.match(result.markdown, /Voyage \| SGN → AMS/);
  assert.match(result.markdown, /route differs from the sealed corridor/);
});

test("the audit holds no tax ID, commitment, nonce, margin floor or wholesale cost", async () => {
  const { desk, bundle } = await sealedDesk();
  const result = await audit(desk, bundle);
  assert.equal(result.ok, true, result.reason);
  const floor = SlyGuard.ledger(desk).find(secret => secret.key === "marginFloorUsd").strings;
  const md = result.markdown;
  for (const value of [PRIVATE.taxId, desk.sealed.commitmentNonce, bundle.manifest.exporterTaxIdCommitment, "17.5%", ...floor]) {
    assert.ok(!md.includes(value), `${value} is in the audit`);
  }
  // Digits can turn up inside hashes by chance, so those are cut before looking.
  const plain = md.replace(/[0-9a-f]{64}|sha256:[0-9a-f]+/g, "").replaceAll(bundle.certificate.filingId, "");
  for (const value of ["0399517", "73.17", "7317", "158.41", "15841"]) {
    assert.ok(!plain.includes(value), `${value} is in the audit`);
  }
  for (const field of ["exporterTaxId", "commitmentNonce", "marginFloorUsd", "unitCostCents"]) {
    const row = md.split("\n").find(line => line.startsWith(`| \`${field}\``));
    assert.match(row, /\| redacted \| 0 \| /, field);
  }
});

test("a declarant name that holds a private value gets no audit", async () => {
  const floor = desk => SlyGuard.ledger(desk).find(secret => secret.key === "marginFloorUsd").strings[0];
  const { desk } = await sealedDesk();
  for (const [name, field] of [[`Lan ${PRIVATE.taxId}`, "exporterTaxId"], ["Lan vn tax_0399517", "exporterTaxId"], [`Lan, floor ${floor(desk)}`, "marginFloorUsd"], ["Lan 158.41", "unitCostCents"]]) {
    const manifest = { ...desk.sealed.manifest, declarant: name };
    const result = await audit(desk, await foreignBundle(manifest, desk.sealed.certificate.filingId));
    assert.equal(result.ok, false, name);
    assert.ok(result.reason.includes(field), result.reason);
    assert.ok(!result.reason.includes(PRIVATE.taxId) && !("markdown" in result));
  }
});

test("a forged certificate, or one carrying private fields, gets no audit", async () => {
  const { desk, bundle } = await sealedDesk();
  const forged = await audit(desk, SealTamper.tamper(bundle).bundle);
  assert.equal(forged.ok, false);
  assert.match(forged.reason, /does not verify.*Digest tampered/);
  const carrying = await foreignBundle({ ...bundle.manifest, extra: { unitCosts: { "SHRIMP-1620": 1 } } }, "PD-1");
  assert.match((await audit(desk, carrying)).reason, /private fields \(unitCosts\)/);
  assert.equal((await audit(desk, "not json")).ok, false);
});

// Cut code spans, where Markdown is literal, then look for anything that would still act.
const outsideCode = line => line.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, "");
const pipes = line => (line.replace(/\\./g, "").match(/\|/g) || []).length;

test("nothing in another exporter's certificate acts as Markdown, HTML, a link or a file path", async () => {
  const { desk, bundle } = await sealedDesk();
  const hostile = structuredClone(bundle.manifest);
  hostile.declarant = "Eve `` | <img src=x onerror=alert(1)> [click](javascript:alert(1))\n# Injected \u202e";
  hostile.exporter = "<script>x</script> | **bold** ![i](http://evil.example/p) www.evil.example a@evil.example";
  hostile.dataset = "```\n\n| new | table |\n|---|---|";
  hostile.lane.origin = "[x](y)";
  hostile.documents = ["a|b", "<b>", "&lt;", "constructor"];
  hostile.lines[0].hsCode = "</td>|";
  hostile.freightQuoteToken = "<svg onload=1>";
  const result = await audit(desk, await foreignBundle(hostile, "../../.PD|<b>/x"));
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.filename, "PD-b-x-clearance-audit.md");
  const lines = result.markdown.split("\n");
  assert.ok(!lines.some(line => line.startsWith("# Injected") || line.startsWith("| new")), "a value started its own line");
  assert.ok(!/[\u202e\r]/.test(result.markdown));
  for (const line of lines.map(outsideCode)) {
    assert.ok(!/<|(?<!\\)\[|(?<!\\)\*\*bold|(?<!\\):\/\/|www\.|a@e/.test(line), `active Markdown in: ${line}`);
  }
  // Every table row has as many cells as its header: no value opened a cell of its own.
  let header = null;
  for (const line of lines) {
    header = line.startsWith("|") ? header ?? pipes(line) : null;
    assert.ok(header === null || pipes(line) === header, `cell count changed: ${line}`);
  }
});

test("neutralizers keep a value as visible text", () => {
  assert.equal(ClearanceAudit.code("a`b|c"), "``a`b\\|c``");
  assert.equal(ClearanceAudit.code("`x\\|y"), "`` `x\\|y ``");
  assert.equal(ClearanceAudit.code("  "), "—");
  assert.equal(ClearanceAudit.text("<a> & &amp; _x_ 1|2"), "&lt;a&gt; & &amp;amp; \\_x\\_ 1\\|2");
  assert.equal(ClearanceAudit.text("see https://x.test"), "see https\\://x.test");
  assert.equal(ClearanceAudit.text("x@y.test"), "x@\u200by.test");
  assert.equal(ClearanceAudit.text("line\r\nbreak\u2028and\u202eflip"), "line break andflip");
  assert.equal(ClearanceAudit.text("y".repeat(400)).length, 161);
  assert.equal(ClearanceAudit.filename("PD-20260310-ABC123"), "PD-20260310-ABC123-clearance-audit.md");
  assert.equal(ClearanceAudit.filename("../.."), "filing-clearance-audit.md");
});

test("lines this desk cannot price are listed as sealed, and another browser's nonce is not claimed", async () => {
  const { desk, bundle } = await sealedDesk();
  const other = structuredClone(bundle.manifest);
  other.lane.country = "__proto__";
  other.lines = [{ sku: "OTHER-SKU", hsCode: "0901.21", quantity: 5, customsValueCents: 12345, dutyCents: 0 }];
  other.freightQuoteToken = "HQ1.broken";
  const result = await audit(desk, await foreignBundle(other, "PD-20260301-AAAAAA"));
  assert.equal(result.ok, true, result.reason);
  assert.match(result.markdown, /\| 0901\.21 \| OTHER-SKU \| unknown SKU \| 5 \| \$123\.45 \| — \| \$0\.00 \|/);
  assert.match(result.markdown, /Not worked out: this desk cannot price these lines/);
  assert.match(result.markdown, /The sealed quote token does not check out/);
  assert.match(result.markdown, /\| `commitmentNonce` \| redacted \| 0 \| not held by this browser/);
  // Someone who only received the certificate, with nothing sealed here, can export too.
  const recipient = await audit(new ClearanceDesk({ clock: fixedClock }), bundle);
  assert.equal(recipient.ok, true, recipient.reason);
  assert.match(recipient.markdown, /\| `commitmentNonce` \| redacted \| 0 \| not held by this browser/);
});

test("the US lane settles in USD with no agreement, and the wire's measurements are reported", async () => {
  const { desk, bundle } = await sealedDesk({ corridor: "tight-margin" });
  const evidence = {
    handshake: { at: "02:00:00", peerOrigin: "http://localhost:8081", messages: 3, bytes: 539, privateBytes: 0 },
    leakGuard: { at: "02:00:05", stripped: 4, privateBytes: 0, posted: true },
  };
  const result = await audit(desk, bundle, { evidence, fx: { ...LIVE, source: "fallback", pending: false } });
  assert.equal(result.ok, true, result.reason);
  assert.match(result.markdown, /USD, so nothing is converted\. Rate badge: `Reference fallback rates \(offline\)`/);
  assert.match(result.markdown, /Vietnam has no trade agreement with the US/);
  assert.match(result.markdown, /3 messages \(539 bytes\) posted to `http:\/\/localhost:8081`, 0 private bytes found/);
  assert.match(result.markdown, /4 private fields stripped from quote_voyage, 0 private bytes crossed postMessage\./);
  assert.ok(!(await audit(desk, bundle)).markdown.includes("Test Leak Guard at"), "nothing measured, nothing claimed");
});

test("the publisher fingerprint always comes with what was checked", async () => {
  const attestation = await readJson("site/attestation.json");
  const check = (options = {}) => ClearanceAudit.publisher(attestation, { origin: ORIGIN, read: readSite, subtle, ...options });
  assert.deepEqual(await check(), { state: "verified", fingerprint: attestation.keyFingerprint });
  assert.equal((await check({ origin: "https://example.org" })).state, "other-origin");
  assert.equal((await check({ read: async () => new Uint8Array() })).state, "failed");
  assert.deepEqual(await ClearanceAudit.publisher(null, { origin: ORIGIN, read: readSite }), { state: "absent", fingerprint: null });
  // The browser helper reads the same files over fetch.
  const fetchImpl = async url => ({ ok: true, json: async () => attestation, arrayBuffer: async () => (await readSite(url.pathname.slice(1))).buffer });
  assert.equal((await ClearanceAudit.sitePublisher({ base: `${ORIGIN}/`, origin: ORIGIN, fetchImpl, subtle })).state, "verified");
  const down = await ClearanceAudit.sitePublisher({ base: `${ORIGIN}/`, origin: ORIGIN, fetchImpl: async () => { throw new Error("offline"); }, subtle });
  assert.equal(down.state, "absent");
});
