// Build docs/: one static folder that GitHub Pages serves as-is.
//   docs/            PortDesk
//   docs/peer/       HarborQuote
//   docs/.nojekyll   so Pages serves .well-known/
//
// The default partner is the published HarborQuote on its own origin. HARBORQUOTE_URL
// can point to another HTTPS HarborQuote network, including the bundled docs/peer copy.
//
// Usage:
//   PAGES_BASE=https://<user>.github.io/<repo>/ node scripts/build-pages.mjs
//   HARBORQUOTE_URL=https://harborquote.pages.dev/harborquote node scripts/build-pages.mjs
//   npm run build:pages -- --portdesk-only   rebuild PortDesk around the existing peer
// The build rewrites the partner URL in docs/portdesk.hocon, its link label, the "How to
// work" tool name and allowed_peers, then rebuilds both networks with the official builder,
// signs each folder's publisher attestation for the addresses it is served from, and audits
// both folders. Rebuild the PortDesk source network before signing its files.
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseExternalAgent } from "../site/runtime/kernel.js";
import { safeName } from "../site/runtime/runner.js";
import { NETWORKS, buildOne, syncAuditor } from "./build-networks.mjs";
import { PUBLISHED, SOURCE_SITES, readAttestation, signAndReport, signSources } from "./sign-attestations.mjs";
import { Auditor } from "../tools/oaw-audit/auditor.mjs";
import { DirSource } from "../tools/oaw-audit/cli.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = path.join(ROOT, "docs");
const LOCAL_PARTNER = "http://localhost:8081/harborquote";
const BUILDER = path.join(ROOT, "vendor", "agentify-website", "scripts", "build_network.mjs");
const portdeskOnly = process.argv.includes("--portdesk-only");

const pagesBase = new URL(process.env.PAGES_BASE || "https://keyrook-labs.github.io/portdesk/");
const partner = process.env.HARBORQUOTE_URL || new URL("harborquote", PUBLISHED.harborquote).href;
const partnerUrl = new URL(partner);
if (partnerUrl.protocol !== "https:") {
  throw new Error(`HARBORQUOTE_URL must use https on a hosted site, not ${partner}.`);
}
const toolName = safeName(parseExternalAgent(partner, partnerUrl.origin).agentName);

const skip = source => !/(^|\/)\.DS_Store$/.test(source);
await syncAuditor();
const source = buildOne(BUILDER, NETWORKS.find(network => network.hocon === "site/portdesk.hocon"));
if (!source.ok) throw new Error(source.output);
await signSources(portdeskOnly ? SOURCE_SITES.filter(site => site.network === "portdesk") : SOURCE_SITES);
// The last build's attestations: kept as they are if this build writes the same files.
const lastPortDesk = await readAttestation(DOCS);
const lastPeer = portdeskOnly ? null : await readAttestation(path.join(DOCS, "peer"));
if (!portdeskOnly) {
  await rm(DOCS, { recursive: true, force: true });
}
await mkdir(DOCS, { recursive: true });
if (portdeskOnly) {
  for (const entry of await readdir(DOCS)) {
    if (entry !== "peer") {
      await rm(path.join(DOCS, entry), { recursive: true, force: true });
    }
  }
}
await cp(path.join(ROOT, "site"), DOCS, { recursive: true, filter: skip });
if (!portdeskOnly) {
  await cp(path.join(ROOT, "peer"), path.join(DOCS, "peer"), { recursive: true, filter: skip });
}
await writeFile(path.join(DOCS, ".nojekyll"), "");

// Point PortDesk at the hosted HarborQuote.
const hoconFile = path.join(DOCS, "portdesk.hocon");
let hocon = await readFile(hoconFile, "utf8");
hocon = hocon.split(LOCAL_PARTNER).join(partner).replace("- For freight, ask harborquote ", `- For freight, ask ${toolName} `);
await writeFile(hoconFile, hocon);
const manifestFile = path.join(DOCS, "agent-manifest.json");
const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
const localOrigin = new URL(LOCAL_PARTNER).origin;
manifest.allowed_peers = [...new Set(manifest.allowed_peers.map(origin =>
  origin === localOrigin ? partnerUrl.origin : origin
))];
await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
const indexFile = path.join(DOCS, "index.html");
const partnerFolder = partner.slice(0, partner.lastIndexOf("/") + 1);
await writeFile(indexFile, (await readFile(indexFile, "utf8")).replace('href="http://localhost:8081/"', `href="${partnerFolder}"`));

// One _headers file at the root covers both folders on Netlify and Cloudflare Pages.
const peerHeaders = (await readFile(path.join(ROOT, "peer", "_headers"), "utf8")).split("\n").filter(line => !line.startsWith("#")).map(line => (line.startsWith("/") ? `/peer${line}` : line)).join("\n");
await writeFile(path.join(DOCS, "_headers"), `${await readFile(path.join(ROOT, "site", "_headers"), "utf8")}${peerHeaders}`);

let failed = false;
const networks = [{ hocon: "docs/portdesk.hocon", manifest: "docs/agent-manifest.json" }];
if (!portdeskOnly) {
  networks.push({ hocon: "docs/peer/harborquote.hocon", manifest: "docs/peer/agent-manifest.json" });
}
for (const network of networks) {
  const result = buildOne(BUILDER, network);
  console.log(`${network.hocon}: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`);
  if (!result.ok) {
    console.log(result.output);
    failed = true;
  }
}
// docs/peer/ is HarborQuote itself, served under PortDesk's Pages site, at the partner
// address and at HarborQuote's own published origin.
const pagesFolder = new URL("./", pagesBase.href.endsWith("/") ? pagesBase : `${pagesBase.href}/`).href;
await signAndReport({ dir: DOCS, network: "portdesk", sites: [pagesFolder], previous: lastPortDesk });
if (!portdeskOnly) {
  await signAndReport({ dir: path.join(DOCS, "peer"), network: "harborquote", sites: [...new Set([PUBLISHED.harborquote, partnerFolder, new URL("peer/", pagesFolder).href])], previous: lastPeer });
}
for (const folder of [DOCS, path.join(DOCS, "peer")]) {
  const report = await Auditor.audit(new DirSource(folder));
  console.log(`oaw-audit ${path.relative(ROOT, folder)}: ${report.summary.status} ${report.summary.score}/100`);
  failed = failed || report.summary.status !== "PASS";
}
console.log(`\nPortDesk allows ${manifest.allowed_peers.length} partner origins. HarborQuote: ${partner} (tool ${toolName})`);
console.log(`Publish docs/ with GitHub Pages ("Deploy from a branch", folder /docs). HarborQuote is at docs/peer/ and can also be deployed alone from peer/.`);
process.exitCode = failed ? 1 : 0;
