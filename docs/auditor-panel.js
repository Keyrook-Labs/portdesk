// The Spec Auditor drawer: runs oaw-audit in this browser against this site, HarborQuote,
// or any CORS-enabled Open Agentic Website, by URL. The auditor in vendor/oaw-audit is a
// copy of tools/oaw-audit (npm run build:networks syncs it; a test checks they match).
// In a browser it reads the code without running it (static analysis).
import { Auditor, UrlSource, toMarkdown } from "./vendor/oaw-audit/auditor.mjs";
import { HarborQuoteClient } from "./harborquote-client.js";
import { h } from "./desk-view.js";

/**
 * The drawer.
 */
export class AuditorPanel {
  static report = null;

  static async open() {
    const dialog = document.getElementById("auditor-drawer");
    const here = new URL("./", import.meta.url).href;
    const peer = `${await HarborQuoteClient.base()}/`;
    const input = h("input", { id: "audit-url", type: "url", value: here, spellcheck: "false", "aria-label": "Site URL to audit" });
    const results = h("div", { id: "audit-results", "aria-live": "polite" });
    const run = async url => {
      input.value = url;
      results.replaceChildren(h("p", { class: "fine" }, `Auditing ${url} …`));
      try {
        const source = await UrlSource.resolve(url);
        AuditorPanel.report = await Auditor.audit(source);
        results.replaceChildren(AuditorPanel.render(AuditorPanel.report));
      } catch (error) {
        results.replaceChildren(h("p", { class: "form-error" }, `Could not audit ${url}: ${error.message}`));
      }
    };
    const form = h("form", { class: "auditor-form", onsubmit: event => { event.preventDefault(); run(input.value.trim()); } },
      input, h("button", { type: "submit", class: "button-ink" }, "Audit"));
    dialog.replaceChildren(h("div", { class: "drawer-inner" },
      h("header", { class: "drawer-head" },
        h("div", {}, h("p", { class: "form-no" }, "oaw-audit 0.3 · community tool"), h("h2", { id: "auditor-heading" }, "Spec Auditor")),
        h("button", { type: "button", class: "button-outline small", onclick: () => dialog.close() }, "Close")),
      h("p", { class: "fine" }, "Twelve checks against the Open Agentic Web MVP profile 0.3 as the agentify-website skill builds it: manifest, network file, discovery parity, an unmodified runtime, the action bridge, callerOrigins on shared actions, guards on irreversible actions, leftovers and secrets, partner links and consent labels, grounding, the sly_data boundary and hosting headers. Any CORS-enabled site works."),
      h("div", { class: "row" },
        h("button", { type: "button", class: "button-outline small", onclick: () => run(here) }, "This site: PortDesk"),
        h("button", { type: "button", class: "button-outline small", onclick: () => run(peer) }, "Partner: HarborQuote")),
      form,
      results,
    ));
    dialog.showModal();
    run(here);
  }

  /**
   * Render a report.
   *
   * :param report: The audit report.
   * :return: An element.
   */
  static render(report) {
    const rows = report.checks.map(check => {
      const notes = check.findings.filter(item => item.level !== "pass");
      const shown = notes.length ? notes : check.findings.slice(0, 1);
      return h("tr", {},
        h("td", { class: "mono" }, check.id),
        h("td", {}, check.title, ...shown.map(item => h("span", { class: "finding" }, `${item.level === "pass" ? "" : `${item.level === "info" ? "NOTE" : item.level.toUpperCase()}: `}${item.text}`))),
        h("td", {}, h("span", { class: `status ${check.status}` }, check.status)));
    });
    const download = () => {
      const blob = new Blob([toMarkdown(report)], { type: "text/markdown" });
      const link = h("a", { href: URL.createObjectURL(blob), download: `oaw-audit-${report.network || "site"}.md` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    return h("div", {},
      h("div", { class: "audit-summary" },
        h("span", { class: "audit-score" }, `${report.summary.score}`),
        h("span", { class: `status ${report.summary.status}` }, report.summary.status),
        h("span", { class: "fine" }, `${report.network || "?"} · ${report.summary.pass} pass · ${report.summary.warn} warn · ${report.summary.fail} fail`),
        h("button", { type: "button", class: "button-outline small", onclick: download }, "Download Markdown")),
      h("table", { class: "ledger audit-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Check"), h("th", {}, "What it checks"), h("th", {}, "Status"))),
        h("tbody", {}, ...rows)));
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  document.getElementById("open-auditor").addEventListener("click", () => AuditorPanel.open());
}
