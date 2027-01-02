// One command for every check before a submission:
//   1. the official build_network.mjs --check on both networks (0 errors, 0 warnings),
//      with the vendored builder and, if OFFICIAL_SKILL_DIR is set, a fresh checkout's;
//   2. oaw-audit --strict on site/ and peer/, and on docs/ and docs/peer/ when built
//      (every check PASS);
//   3. the vendored skill files are byte-identical to OFFICIAL_SKILL_DIR, when set;
//   4. node --test on tests/.
// Usage: [OFFICIAL_SKILL_DIR=<agentic-web>/skills/agentify-website] node scripts/verify-all.mjs
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const official = process.env.OFFICIAL_SKILL_DIR;
const steps = [["Official builder (vendored copy)", ["scripts/build-networks.mjs", "--check"]]];
if (official && existsSync(official)) {
  steps.push(["Official builder (OFFICIAL_SKILL_DIR)", ["scripts/build-networks.mjs", "--check", "--skill", official]]);
}
steps.push(["oaw-audit site/", ["tools/oaw-audit/cli.mjs", "site", "--strict"]]);
steps.push(["oaw-audit peer/", ["tools/oaw-audit/cli.mjs", "peer", "--strict"]]);
// The GitHub Pages build (npm run build:pages), when it is present.
for (const folder of ["docs", "docs/peer"]) {
  if (existsSync(path.join(ROOT, folder, "agent-manifest.json"))) {
    steps.push([`oaw-audit ${folder}/`, ["tools/oaw-audit/cli.mjs", folder, "--strict"]]);
  }
}
steps.push(["node --test", ["--test", "tests/*.test.mjs"]]);

let failed = 0;
if (official && existsSync(official)) {
  for (const rel of ["scripts/build_network.mjs", "scripts/serve_site.mjs", "scripts/check_partner.mjs", "templates/network.hocon", "templates/bridge/action-bridge.html"]) {
    const same = (await readFile(path.join(official, rel), "utf8")) === (await readFile(path.join(ROOT, "vendor", "agentify-website", rel), "utf8"));
    console.log(`${same ? "PASS" : "FAIL"}  vendor/agentify-website/${rel} ${same ? "matches" : "differs from"} the official copy`);
    failed += same ? 0 : 1;
  }
}
for (const [label, args] of steps) {
  const run = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
  const output = `${run.stdout}${run.stderr}`;
  const tail = label === "node --test" ? output.split("\n").filter(line => /^# (tests|pass|fail|skipped)/.test(line)).join(" · ") : output.split("\n").filter(line => /→|^Result:/.test(line)).join(" | ");
  console.log(`${run.status === 0 ? "PASS" : "FAIL"}  ${label}  ${tail}`);
  if (run.status !== 0) {
    failed += 1;
    console.log(output);
  }
}
console.log(failed ? `\n${failed} step(s) failed.` : "\nAll checks passed.");
process.exitCode = failed ? 1 : 0;
