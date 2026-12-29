// The Spec Auditor drawer: runs oaw-audit in this browser against this site, HarborQuote,
// or any CORS-enabled Open Agentic Website, by URL or with one of the quick-audit chips
// (live sites on other HTTPS origins). The auditor in vendor/oaw-audit is a copy of
// tools/oaw-audit (npm run build:networks syncs it; a test checks they match).
// In a browser it reads the code without running it (static analysis).
// Opening PortDesk with ?audit=<address> runs that audit, and each result has a link that
// does so again and a README badge.
import { Auditor, UrlSource, toMarkdown } from "./vendor/oaw-audit/auditor.mjs";
import { PORTDESK_URL, auditPermalink, auditTarget, badgeFile, badgeMarkdown, badgeSvg } from "./vendor/oaw-audit/badge.mjs";
import { DeskView, h } from "./desk-view.js";

/**
 * The drawer.
 */
export class AuditorPanel {
  static report = null;
  // Counts the audits started, so a slow earlier one cannot replace a later result.
  static runs = 0;

  /**
   * Open the drawer and run an audit.
   *
   * :param request: What requested() read from a ?audit= link, or null for this site.
   */
  static open(request = null) {
    const dialog = document.getElementById("auditor-drawer");
    const here = new URL("./", import.meta.url).href;
    const input = h("input", { id: "audit-url", type: "url", value: here, spellcheck: "false", "aria-label": "Site URL to audit" });
    const results = h("div", { id: "audit-results", "aria-live": "polite" });
    const run = async url => {
      input.value = url;
      for (const chip of chips.querySelectorAll("button")) {
        chip.setAttribute("aria-pressed", String(chip.dataset.url === url));
      }
      results.replaceChildren(h("p", { class: "fine" }, `Auditing ${url} …`));
      const ticket = ++AuditorPanel.runs;
      try {
        const source = await UrlSource.resolve(url);
        const report = await Auditor.audit(source);
        if (ticket === AuditorPanel.runs) {
          AuditorPanel.report = report;
          results.replaceChildren(AuditorPanel.render(report));
        }
      } catch (error) {
        if (ticket === AuditorPanel.runs) {
          results.replaceChildren(h("p", { class: "form-error" }, `Could not audit ${url}: ${error.message}`));
        }
      }
    };
    const form = h("form", { class: "auditor-form", onsubmit: event => { event.preventDefault(); run(input.value.trim()); } },
      input, h("button", { type: "submit", class: "button-ink" }, "Audit"));
    // One click audits a live Open Agentic Website on another origin.
    const chips = h("div", { class: "audit-chips", role: "group", "aria-label": "Quick audit" },
      h("span", { class: "audit-chips-label" }, "Quick audit"),
      ...AuditorPanel.sites(here).map(site => h("button", { type: "button", class: "audit-chip", "data-url": site.url, title: site.url, "aria-pressed": "false", "aria-label": `${site.name} (${site.where})`, onclick: () => run(site.url) },
        site.name, h("span", { class: "audit-chip-host" }, site.where))));
    dialog.replaceChildren(h("div", { class: "drawer-inner" },
      h("header", { class: "drawer-head" },
        h("div", {}, h("p", { class: "form-no" }, "oaw-audit 0.3 · community tool"), h("h2", { id: "auditor-heading" }, "Spec Auditor")),
        h("button", { type: "button", class: "button-outline small", onclick: () => dialog.close() }, "Close")),
      h("p", { class: "fine" }, "Twelve checks against the Open Agentic Web MVP profile 0.3 as the agentify-website skill builds it: manifest, network file, discovery parity, the reference runtime and action-bridge page (the profile also allows other runtimes), callerOrigins on shared actions, guards on irreversible actions, leftovers and secrets, partner links and consent labels, grounding, every agent's sly_data boundary and hosting headers. Any CORS-enabled site works, and each result has a shareable link and a README badge."),
      form,
      chips,
      results,
    ));
    dialog.showModal();
    if (request && !request.ok) {
      results.replaceChildren(h("p", { class: "form-error", role: "alert" }, `This audit link was not run. ${request.reason}`));
    } else {
      run(request ? request.url : here);
    }
  }

  /**
   * The audit a page address asks for.
   *
   * :param search: location.search.
   * :return: null without ?audit=, otherwise what auditTarget says about it.
   */
  static requested(search) {
    const params = new URLSearchParams(search);
    return params.has("audit") ? auditTarget(params.get("audit")) : null;
  }

  /**
   * What a result shares. An https address links to the hosted PortDesk. An address on this
   * machine means nothing elsewhere, so its link opens this desk.
   *
   * :param report: The audit report.
   * :param here: This site's folder URL.
   * :return: {link or null, local, markdown, svg, file}.
   */
  static share(report, here) {
    const target = auditTarget(report.target);
    const local = target.ok && target.url.startsWith("http:");
    const page = local ? here : PORTDESK_URL;
    return {
      link: auditPermalink(report.target, page),
      local,
      markdown: badgeMarkdown(report, { target: report.target, page }),
      svg: badgeSvg(report),
      file: badgeFile(report),
    };
  }

  /**
   * Copy text, or select it for the keyboard when the browser refuses the clipboard.
   */
  static async copy(field, what, note) {
    try {
      await navigator.clipboard.writeText(field.value);
      note.className = "audit-share-note ok";
      note.textContent = `Copied the ${what}.`;
    } catch (error) {
      field.focus();
      field.select();
      note.className = "audit-share-note bad";
      note.textContent = `The clipboard is blocked. The ${what} is selected: press ⌘C or Ctrl+C.`;
    }
  }

  /**
   * The badge preview, the audit link and README snippet, and their buttons.
   *
   * :param report: The audit report.
   * :return: An element.
   */
  static shareCard(report) {
    const share = AuditorPanel.share(report, new URL("./", import.meta.url).href);
    const link = h("textarea", { id: "audit-link", readonly: true, rows: "2", spellcheck: "false" }, share.link || "");
    const markdown = h("textarea", { id: "audit-badge-md", readonly: true, rows: "3", spellcheck: "false" }, share.markdown);
    const note = h("p", { class: "audit-share-note", role: "status" }, !share.link
      ? "No audit link: only https:// addresses, or http:// on this machine, can be linked."
      : share.local ? "This address is on your machine, so the link works only here." : "The link runs this audit again, live.");
    const button = (id, label, onclick, disabled = false) => h("button", { type: "button", class: "button-outline small", id, disabled, onclick }, label);
    return h("section", { class: "audit-share", "aria-label": "Share this audit" },
      h("div", { class: "audit-share-head" },
        h("img", { class: "audit-badge", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(share.svg)}`, alt: `oaw-audit ${report.summary.score}/100 ${report.summary.status}` }),
        h("span", { class: "form-no" }, "Compliance badge")),
      h("label", { for: "audit-link" }, "Audit link"), link,
      h("label", { for: "audit-badge-md" }, "README badge"), markdown,
      h("div", { class: "audit-share-actions" },
        button("copy-audit-link", "Copy Audit Link", () => AuditorPanel.copy(link, "audit link", note), !share.link),
        button("copy-badge-md", "Copy Badge (.md)", () => AuditorPanel.copy(markdown, "badge Markdown", note)),
        button("download-badge-svg", "Download Badge (.svg)", () => DeskView.download(share.file, share.svg, "image/svg+xml"))),
      note);
  }

  /**
   * The quick-audit sites: this desk and three live sites on other HTTPS origins.
   *
   * :param here: This site's folder URL.
   * :return: [{name, where, url}].
   */
  static sites(here) {
    return [
      { name: "PortDesk", where: "this desk", url: here },
      { name: "HarborQuote", where: "pages.dev", url: "https://harborquote-peer.pages.dev/" },
      { name: "BeaconGrid", where: "github.io", url: "https://keyrook-labs.github.io/beacongrid/" },
      { name: "Fieldcraft", where: "pages.dev", url: "https://fieldcraft-optical.pages.dev/" },
    ];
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
      AuditorPanel.shareCard(report),
      h("table", { class: "ledger audit-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Check"), h("th", {}, "What it checks"), h("th", {}, "Status"))),
        h("tbody", {}, ...rows)));
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  document.getElementById("open-auditor").addEventListener("click", () => AuditorPanel.open());
  const request = AuditorPanel.requested(location.search);
  if (request) {
    AuditorPanel.open(request);
  }
}
