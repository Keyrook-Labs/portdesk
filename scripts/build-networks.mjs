// Build both agent networks with the official agentify-website builder, and fail on any
// error or warning. Also copies tools/oaw-audit into site/vendor/oaw-audit for the
// page's Spec Auditor drawer, writes the badge images into site/badges, and re-signs
// attestation.json in site/ and peer/ when the files it covers changed.
//
// Usage: node scripts/build-networks.mjs [--check] [--skill <skills/agentify-website folder>]
//   --check  Only check that the generated files are up to date (build_network.mjs --check).
//   --skill  Use the builder from another copy of the skill, such as a fresh checkout of
//            cognizant-ai-labs/agentic-web. The default is the unchanged copy in vendor/.
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signSources } from "./sign-attestations.mjs";
import { AUDIT_CHECK_COUNT, Auditor } from "../tools/oaw-audit/auditor.mjs";
import { badgeFile, badgeSvg } from "../tools/oaw-audit/badge.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const NETWORKS = [
  { hocon: "site/portdesk.hocon", manifest: "site/agent-manifest.json" },
  { hocon: "peer/harborquote.hocon", manifest: "peer/agent-manifest.json" },
];

/**
 * Run the official builder on one network.
 *
 * :param builder: The path of build_network.mjs.
 * :param network: {hocon, manifest}, relative to the repository root.
 * :param check: Pass --check.
 * :param cwd: The folder the paths are relative to.
 * :return: {ok, errors, warnings, output}.
 */
export function buildOne(builder, network, check = false, cwd = ROOT) {
  const args = [builder, network.hocon, "--manifest", network.manifest];
  if (check) {
    args.push("--check");
  }
  const run = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  const output = `${run.stdout}${run.stderr}`;
  const errors = output.split("\n").filter(line => line.startsWith("ERROR:") || line.startsWith("Build failed"));
  const warnings = output.split("\n").filter(line => line.startsWith("WARNING:"));
  return { ok: run.status === 0 && !errors.length && !warnings.length, errors, warnings, output, status: run.status };
}

/**
 * Copy the auditor into the site for the browser drawer.
 */
export async function syncAuditor() {
  const target = path.join(ROOT, "site", "vendor", "oaw-audit");
  await mkdir(target, { recursive: true });
  for (const file of ["auditor.mjs", "badge.mjs", "runtime-fingerprint.mjs"]) {
    await copyFile(path.join(ROOT, "tools", "oaw-audit", file), path.join(target, file));
  }
}

/**
 * Every result the current checks can give, one per badge image.
 *
 * :return: Report summaries with distinct badge file names.
 */
export function badgeResults(checks = AUDIT_CHECK_COUNT) {
  const results = new Map();
  for (let pass = 0; pass <= checks; pass += 1) {
    for (let warn = 0; pass + warn <= checks; warn += 1) {
      const summary = Auditor.summarize(pass, warn, checks - pass - warn);
      results.set(badgeFile(summary), summary);
    }
  }
  return [...results.values()];
}

/**
 * Write site/badges, the images that README badge snippets point to. A static host cannot
 * draw a badge per request, so each possible one is drawn here.
 */
export async function writeBadges() {
  const target = path.join(ROOT, "site", "badges");
  await mkdir(target, { recursive: true });
  const results = badgeResults();
  const keep = new Set(results.map(badgeFile));
  for (const existing of await readdir(target)) {
    if (existing.endsWith(".svg") && !keep.has(existing)) {
      await rm(path.join(target, existing), { force: true });
    }
  }
  for (const result of results) {
    await writeFile(path.join(target, badgeFile(result)), badgeSvg(result));
  }
}

async function main(argv) {
  const check = argv.includes("--check");
  const skillIndex = argv.indexOf("--skill");
  const skill = skillIndex >= 0 ? path.resolve(argv[skillIndex + 1]) : path.join(ROOT, "vendor", "agentify-website");
  const builder = path.join(skill, "scripts", "build_network.mjs");
  if (!check) {
    await syncAuditor();
    await writeBadges();
  }
  let failed = false;
  for (const network of NETWORKS) {
    const result = buildOne(builder, network, check);
    process.stdout.write(result.output);
    console.log(`→ ${network.hocon}: ${result.errors.length} error(s), ${result.warnings.length} warning(s)\n`);
    failed = failed || !result.ok;
  }
  if (!check && !failed) {
    await signSources();
  }
  return failed ? 1 : 0;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  process.exitCode = await main(process.argv.slice(2));
}
