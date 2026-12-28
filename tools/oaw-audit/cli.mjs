#!/usr/bin/env node
// oaw-audit command line.
//
// Usage:
//   node tools/oaw-audit/cli.mjs <site folder | site URL | network URL> [--json | --markdown]
//        [--out FILE] [--strict] [--no-exec]
//
// A folder is read from disk. For a folder, bridge/bridge-actions.js is imported in Node to
// read its registered definitions, the way the bridge frame would (it runs the site's code:
// audit only folders you trust, or pass --no-exec for static analysis). A URL is read over
// HTTP, with static analysis only. Exits 1 on FAIL, and on WARN with --strict.
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Auditor, UrlSource, toMarkdown } from "./auditor.mjs";

/**
 * Reads a site folder from disk.
 */
export class DirSource {
  /**
   * :param root: The site folder.
   */
  constructor(root) {
    this.root = path.resolve(root);
    this.kind = "dir";
    this.label = this.root;
  }

  resolve(rel) {
    const full = path.resolve(this.root, rel);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) {
      throw new Error(`${rel} is outside the site folder.`);
    }
    return full;
  }

  async read(rel) {
    try {
      return await readFile(this.resolve(rel), "utf8");
    } catch (error) {
      return null;
    }
  }

  async bytes(rel) {
    try {
      return new Uint8Array(await readFile(this.resolve(rel)));
    } catch (error) {
      return null;
    }
  }

  /**
   * List the files under a folder of the site, relative to that folder.
   *
   * :param rel: The folder, "" for the site root.
   * :return: A promise of relative paths, or null when it is not a folder.
   */
  async list(rel) {
    const start = this.resolve(rel || ".");
    try {
      if (!(await stat(start)).isDirectory()) {
        return null;
      }
    } catch (error) {
      return null;
    }
    const out = [];
    const walk = async (dir, prefix) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".DS_Store") {
          continue;
        }
        const child = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name), child);
        } else {
          out.push(child);
        }
      }
    };
    await walk(start, "");
    return out.sort();
  }
}

/**
 * Parse the arguments.
 *
 * :param argv: The arguments after the script name.
 * :return: The options.
 */
function parse(argv) {
  const options = { target: null, format: "text", out: null, strict: false, exec: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") options.format = "json";
    else if (arg === "--markdown" || arg === "--md") options.format = "markdown";
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--no-exec") options.exec = false;
    else if (arg === "--out") options.out = argv[++i];
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (!options.target) options.target = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return options;
}

/**
 * Plain text for the terminal.
 *
 * :param report: The report.
 * :return: Text.
 */
function toText(report) {
  const mark = { PASS: "PASS", WARN: "WARN", FAIL: "FAIL" };
  const lines = [`oaw-audit ${report.version} · ${report.network || "?"} · ${report.target}`, ""];
  for (const check of report.checks) {
    lines.push(`${mark[check.status]}  ${check.id}  ${check.title}`);
    for (const item of check.findings) {
      if (item.level !== "pass") {
        lines.push(`        ${item.level === "info" ? "NOTE" : item.level.toUpperCase()}: ${item.text}`);
      }
    }
  }
  lines.push("", `Result: ${report.summary.status} · score ${report.summary.score}/100 · ${report.summary.pass} pass, ${report.summary.warn} warn, ${report.summary.fail} fail`);
  return lines.join("\n");
}

/**
 * Run the CLI.
 *
 * :param argv: The arguments after the script name.
 * :return: A promise of the exit code.
 */
export async function main(argv) {
  let options;
  try {
    options = parse(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.help || !options.target) {
    console.log("Usage: node tools/oaw-audit/cli.mjs <site folder | URL> [--json | --markdown] [--out FILE] [--strict] [--no-exec]");
    return options.help ? 0 : 2;
  }
  let source;
  const auditOptions = {};
  if (/^https?:\/\//i.test(options.target)) {
    source = await UrlSource.resolve(options.target);
  } else {
    source = new DirSource(options.target);
    if (options.exec) {
      auditOptions.importModule = rel => import(pathToFileURL(source.resolve(rel)).href);
    }
  }
  const report = await Auditor.audit(source, auditOptions);
  const text = options.format === "json" ? `${JSON.stringify(report, null, 2)}\n` : options.format === "markdown" ? toMarkdown(report) : `${toText(report)}\n`;
  if (options.out) {
    await writeFile(options.out, text);
    console.log(`Wrote ${options.out}: ${report.summary.status} (${report.summary.score}/100)`);
  } else {
    process.stdout.write(text);
  }
  if (report.summary.status === "FAIL" || (options.strict && report.summary.status === "WARN")) {
    return 1;
  }
  return 0;
}

const invoked = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  process.exitCode = await main(process.argv.slice(2));
}
