// The Spec Auditor drawer: runs oaw-audit in this browser against this site, HarborQuote,
// or any CORS-enabled Open Agentic Website, by URL or with one of the quick-audit chips
// (live sites on other HTTPS origins). The auditor in vendor/oaw-audit is a copy of
// tools/oaw-audit (npm run build:networks syncs it; a test checks they match).
// In a browser it reads the code without running it (static analysis).
// Opening PortDesk with ?audit=<address> runs that audit, and each result has a link that
// does so again and a README badge.
import { AUDIT_CHECK_COUNT, Auditor, UrlSource, meshToMarkdown, meshToSvg, toMarkdown, toSarif } from "./vendor/oaw-audit/auditor.mjs";
import { PORTDESK_URL, auditPermalink, auditTarget, badgeFile, badgeMarkdown, badgeSvg } from "./vendor/oaw-audit/badge.mjs";
import { DeskView, h, s } from "./desk-view.js";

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
    const runCompare = async (urlA, urlB, labelA, labelB) => {
      input.value = urlA;
      for (const chip of chips.querySelectorAll("button")) {
        chip.setAttribute("aria-pressed", "false");
      }
      results.replaceChildren(h("p", { class: "fine" }, `Comparing ${labelA} vs ${labelB} across all ${AUDIT_CHECK_COUNT} checks …`));
      const ticket = ++AuditorPanel.runs;
      try {
        const [srcA, srcB] = await Promise.all([UrlSource.resolve(urlA), UrlSource.resolve(urlB)]);
        const [repA, repB] = await Promise.all([Auditor.audit(srcA), Auditor.audit(srcB)]);
        if (ticket === AuditorPanel.runs) {
          AuditorPanel.report = repA;
          results.replaceChildren(AuditorPanel.renderCompare(repA, repB, labelA, labelB));
        }
      } catch (error) {
        if (ticket === AuditorPanel.runs) {
          results.replaceChildren(h("p", { class: "form-error" }, `Could not compare sites: ${error.message}`));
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
    const compareBar = h("div", { class: "audit-chips audit-compare-bar", role: "group", "aria-label": "Compare two sites" },
      h("span", { class: "audit-chips-label" }, "Compare C01–C17"),
      h("button", { type: "button", class: "audit-chip", id: "compare-hq", onclick: () => runCompare(here, "https://harborquote-peer.pages.dev/", "PortDesk", "HarborQuote") },
        "vs HarborQuote", h("span", { class: "audit-chip-host" }, "2-origin pair")),
      h("button", { type: "button", class: "audit-chip", id: "compare-bg", onclick: () => runCompare(here, "https://keyrook-labs.github.io/beacongrid/", "PortDesk", "BeaconGrid") },
        "vs BeaconGrid", h("span", { class: "audit-chip-host" }, "trust registry")),
      h("button", { type: "button", class: "audit-chip", id: "compare-fc", onclick: () => runCompare(here, "https://fieldcraft-optical.pages.dev/", "PortDesk", "Fieldcraft") },
        "vs Fieldcraft", h("span", { class: "audit-chip-host" }, "agentify-dom")),
      h("button", { type: "button", class: "audit-chip", id: "compare-lg", onclick: () => runCompare(here, "https://landedgate.pages.dev/", "PortDesk", "LandedGate") },
        "vs LandedGate", h("span", { class: "audit-chip-host" }, "export peer")),
      h("button", { type: "button", class: "audit-chip", id: "compare-r7", onclick: () => runCompare(here, "https://r7ai.xyz/agentic/", "PortDesk", "R7 Trust Mesh") },
        "vs R7 Mesh", h("span", { class: "audit-chip-host" }, "trust mesh")),
      h("button", { type: "button", class: "audit-chip", id: "compare-sm", onclick: () => runCompare(here, "https://symbiomesh-plant.vercel.app/", "PortDesk", "SymbioMesh") },
        "vs SymbioMesh", h("span", { class: "audit-chip-host" }, "partner mesh")),
      h("button", { type: "button", class: "audit-chip", id: "compare-ht", onclick: () => runCompare(here, "https://hanoi-trip.hanoi-trip-agentic-web.workers.dev/", "PortDesk", "Hanoi Trip") },
        "vs Hanoi Trip", h("span", { class: "audit-chip-host" }, "5-origin net")),
      h("button", { type: "button", class: "audit-chip", id: "compare-vm", onclick: () => runCompare(here, "https://andrewyghub.github.io/verimesh-agentic-web/", "PortDesk", "VeriMesh") },
        "vs VeriMesh", h("span", { class: "audit-chip-host" }, "PR #495")),
      h("button", { type: "button", class: "audit-chip", id: "compare-te", onclick: () => runCompare(here, "https://taught-elsewhere.pages.dev/", "PortDesk", "Taught Elsewhere") },
        "vs Taught Else", h("span", { class: "audit-chip-host" }, "PR #497")),
      h("button", { type: "button", class: "audit-chip", id: "compare-fs", onclick: () => runCompare(here, "https://fieldsense-mesh-hub.pages.dev/", "PortDesk", "FieldSense") },
        "vs FieldSense", h("span", { class: "audit-chip-host" }, "PR #500")),
      h("button", { type: "button", class: "audit-chip", id: "compare-cp", onclick: () => runCompare(here, "https://clearport-customs-desk.pinnaclefi-app.workers.dev/", "PortDesk", "ClearPort") },
        "vs ClearPort", h("span", { class: "audit-chip-host" }, "PR #501")),
      h("button", { type: "button", class: "audit-chip", id: "compare-tb", onclick: () => runCompare(here, "https://tariffbridge-desk.vercel.app/", "PortDesk", "TariffBridge") },
        "vs TariffBridge", h("span", { class: "audit-chip-host" }, "PR #502")),
      h("button", { type: "button", class: "audit-chip", id: "compare-ld", onclick: () => runCompare(here, "https://ccfuture-lhy.github.io/landed-desk/", "PortDesk", "LandedDesk") },
        "vs LandedDesk", h("span", { class: "audit-chip-host" }, "PR #514")),
      h("button", { type: "button", class: "audit-chip", id: "audit-keyrook-suite", onclick: async () => {
        const ticket = ++AuditorPanel.runs;
        const targets = [
          ["PortDesk", here],
          ["HarborQuote", "https://harborquote-peer.pages.dev/"],
          ["BeaconGrid", "https://keyrook-labs.github.io/beacongrid/"],
          ["Fieldcraft", "https://fieldcraft-optical.pages.dev/"],
        ];
        results.replaceChildren(h("p", { class: "fine" }, "Auditing all 4 PR #481 Keyrook Labs sites across C01–C17…"));
        try {
          const reports = await Promise.all(targets.map(([label, url]) =>
            Auditor.audit(url).then(report => ({ label, url, report })).catch(err => ({ label, url, error: err.message }))));
          if (ticket === AuditorPanel.runs) results.replaceChildren(AuditorPanel.renderSuite(reports));
        } catch (error) {
          if (ticket === AuditorPanel.runs) results.replaceChildren(h("p", { class: "form-error", role: "alert" }, `Suite failed: ${error.message}`));
        }
      } },
        "4-Site Suite", h("span", { class: "audit-chip-host" }, "PR #481 ×4")));
    const meshButton = h("button", { id: "audit-mesh-btn", type: "button", class: "button-outline small", onclick: async () => {
      const currentUrl = auditTarget(input.value);
      const ticket = ++AuditorPanel.runs;
      if (!currentUrl.ok) {
        results.replaceChildren(h("p", { class: "form-error", role: "alert" }, currentUrl.reason));
        return;
      }
      results.replaceChildren(h("p", { class: "fine" }, `Verifying the partner mesh for ${currentUrl.url} …`));
      meshButton.disabled = true;
      try {
        const mesh = await Auditor.auditMesh(currentUrl.url);
        if (ticket === AuditorPanel.runs) results.replaceChildren(AuditorPanel.renderMesh(mesh));
      } catch (error) {
        if (ticket === AuditorPanel.runs) {
          results.replaceChildren(h("p", { class: "form-error", role: "alert" }, `Could not verify the partner mesh: ${error.message}`));
        }
      } finally {
        meshButton.disabled = false;
      }
    } }, "Verify Partner Mesh");
    dialog.replaceChildren(h("div", { class: "drawer-inner" },
      h("header", { class: "drawer-head" },
        h("div", {}, h("p", { class: "form-no" }, "oaw-audit 2.6 · C01–C17"), h("h2", { id: "auditor-heading" }, "Spec Auditor")),
        h("button", { type: "button", class: "button-outline small", onclick: () => dialog.close() }, "Close")),
      h("div", { class: "auditor-pills" },
        ...["MVP 0.3", "Injection", "Mesh Reachability", "ECDSA P-256", "BYOK Direct"].map(tag => h("span", { class: "auditor-pill" }, tag))),
      form,
      chips,
      compareBar,
      meshButton,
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

  static renderSuite(entries) {
    const passCount = entries.filter(e => e.report?.summary?.status === "PASS").length;
    const rows = entries.map(e => {
      if (e.error) {
        return h("tr", {},
          h("td", { class: "mono" }, e.label),
          h("td", { class: "num bad" }, "ERR"),
          h("td", {}, e.error),
        );
      }
      const s = e.report.summary;
      return h("tr", {},
        h("td", { class: "mono" }, e.label),
        h("td", { class: `num ${s.status === "PASS" ? "ok" : "warn"}` }, `${s.score}/100`),
        h("td", { class: "mono" }, `${s.pass}/${e.report.checks.length} PASS · ${s.warn} warn · ${s.fail} fail`),
      );
    });
    return h("div", { class: "audit-result", id: "audit-suite-result" },
      h("div", { class: "audit-head" },
        h("div", {},
          h("p", { class: "audit-score" }, `${passCount}/${entries.length} PASS`),
          h("p", { class: "audit-target" }, "PR #481 Keyrook Labs 4-Site Conformance Suite (C01–C17)")),
        h("span", { class: `status ${passCount === entries.length ? "ok" : "warn"}` }, passCount === entries.length ? "ALL 100/100" : "MIXED")),
      h("table", { class: "audit-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Site"), h("th", {}, "Score"), h("th", {}, "Checks"))),
        h("tbody", {}, ...rows)));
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
      ? "Local/non-HTTPS target: permalink unavailable."
      : share.local ? "Localhost permalink (this machine only)." : "Live audit permalink ready.");
    const button = (id, label, onclick, disabled = false) => h("button", { type: "button", class: "button-outline small", id, disabled, onclick }, label);
    return h("section", { class: "audit-share", "aria-label": "Share this audit" },
      h("div", { class: "audit-share-head" },
        h("img", { class: "audit-badge", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(share.svg)}`, alt: `oaw-audit ${report.summary.score}/100 ${report.summary.status}` }),
        h("div", { class: "audit-share-actions" },
          button("copy-audit-link", "Link", () => AuditorPanel.copy(link, "audit link", note), !share.link),
          button("copy-badge-md", "Badge .md", () => AuditorPanel.copy(markdown, "badge Markdown", note)),
          button("download-badge-svg", "SVG", () => DeskView.download(share.file, share.svg, "image/svg+xml")))),
      h("details", { class: "audit-share-raw" },
        h("summary", {}, "Inspect permalink & Markdown snippet"),
        h("label", { for: "audit-link" }, "Audit link"), link,
        h("label", { for: "audit-badge-md" }, "README badge"), markdown),
      note);
  }

  /** Crisp SVG progress ring for compliance scores. */
  static scoreRing(score, status, size = 54) {
    const clamped = Math.max(0, Math.min(100, Number(score) || 0));
    const r = 21;
    const c = 2 * Math.PI * r;
    const tone = status === "PASS" ? "#0B7048" : status === "WARN" ? "#A0601A" : "#B4322A";
    return s("svg", { class: "audit-ring", viewBox: "0 0 54 54", width: size, height: size, role: "img", "aria-label": `${clamped} of 100 ${status}` },
      s("circle", { cx: 27, cy: 27, r, fill: "none", stroke: "#E2DAC7", "stroke-width": 4.5 }),
      s("circle", { cx: 27, cy: 27, r, fill: "none", stroke: tone, "stroke-width": 4.5, "stroke-linecap": "round", "stroke-dasharray": `${((c * clamped) / 100).toFixed(1)} ${c.toFixed(1)}`, transform: "rotate(-90 27 27)" }),
      s("text", { x: 27, y: 31.5, "text-anchor": "middle", fill: tone, "font-family": "var(--mono)", "font-size": 14, "font-weight": 700 }, String(clamped)));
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

  /** Compact 17-cell conformance heatmap strip (C01..C17) for instant visual scanning. */
  static heatmapStrip(checks, label = null) {
    const cells = (checks || []).map(check => {
      const tone = String(check.status || "WARN").toLowerCase();
      return h("span", {
        class: `audit-heat-cell ${tone}`,
        title: `${check.id}: ${check.title} (${check.status})`,
      }, check.id);
    });
    return h("div", { class: "audit-heat-row", role: "img", "aria-label": `${label ? `${label}: ` : ""}${(checks || []).filter(c => c.status === "PASS").length}/${(checks || []).length} checks passing` },
      label ? h("span", { class: "audit-heat-label mono" }, label) : null,
      h("div", { class: "audit-heatmap" }, ...cells));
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
        AuditorPanel.scoreRing(report.summary.score, report.summary.status),
        h("div", { class: "audit-summary-meta" },
          h("div", { class: "audit-summary-top" },
            h("span", { class: "audit-score visually-hidden" }, `${report.summary.score}`),
            h("span", { class: `status ${report.summary.status}` }, report.summary.status),
            h("span", { class: "mono" }, report.network || "?")),
          h("span", { class: "fine" }, `${report.summary.pass} pass · ${report.summary.warn} warn · ${report.summary.fail} fail`)),
        h("div", { class: "audit-summary-actions" },
          h("button", { type: "button", class: "button-outline small", onclick: download }, "Markdown"),
          h("button", { type: "button", class: "button-outline small", id: "download-sarif", onclick: () => DeskView.download(`oaw-audit-${report.network || "site"}.sarif.json`, toSarif(report), "application/sarif+json") }, "SARIF"))),
      AuditorPanel.heatmapStrip(report.checks),
      AuditorPanel.shareCard(report),
      h("table", { class: "ledger audit-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Check"), h("th", {}, "What it checks"), h("th", {}, "Status"))),
        h("tbody", {}, ...rows)));
  }

  /**
   * Render a side-by-side comparison of two sites.
   */
  static renderCompare(repA, repB, labelA, labelB) {
    const byId = new Map(repB.checks.map(c => [c.id, c]));
    const rows = repA.checks.map(cA => {
      const cB = byId.get(cA.id);
      return h("tr", {},
        h("td", { class: "mono" }, cA.id),
        h("td", {}, cA.title),
        h("td", {}, h("span", { class: `status ${cA.status}` }, cA.status)),
        h("td", {}, cB ? h("span", { class: `status ${cB.status}` }, cB.status) : "—"));
    });
    return h("div", { id: "audit-compare-view" },
      h("div", { class: "audit-summary audit-compare-summary" },
        h("div", { class: "audit-compare-side" },
          AuditorPanel.scoreRing(repA.summary.score, repA.summary.status, 48),
          h("div", {}, h("span", { class: "form-no" }, labelA), h("div", {}, h("span", { class: `status ${repA.summary.status}` }, repA.summary.status)))),
        h("span", { class: "fine mono" }, "VS"),
        h("div", { class: "audit-compare-side" },
          AuditorPanel.scoreRing(repB.summary.score, repB.summary.status, 48),
          h("div", {}, h("span", { class: "form-no" }, labelB), h("div", {}, h("span", { class: `status ${repB.summary.status}` }, repB.summary.status))))),
      h("div", { class: "audit-compare-heats" },
        AuditorPanel.heatmapStrip(repA.checks, labelA),
        AuditorPanel.heatmapStrip(repB.checks, labelB)),
      h("table", { class: "ledger audit-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Check"), h("th", {}, "Rule (C01–C17)"), h("th", {}, labelA), h("th", {}, labelB))),
        h("tbody", {}, ...rows)));
  }

  static renderMesh(mesh) {
    const marks = { reachable: "PASS", "cors-blocked": "WARN", unreachable: "FAIL" };
    const recipMark = { mutual: "PASS", provider: "PASS", "one-way": "WARN", unknown: "FAIL" };
    const markdown = meshToMarkdown(mesh);
    const svgText = meshToSvg(mesh);
    let svgEl = null;
    try {
      const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
      if (parsed.documentElement && parsed.documentElement.tagName.toLowerCase() === "svg") {
        svgEl = document.importNode(parsed.documentElement, true);
      }
    } catch {}
    const note = h("span", { class: "audit-share-note", role: "status" });
    const copyMesh = async () => {
      try {
        await navigator.clipboard.writeText(markdown);
        note.className = "audit-share-note ok";
        note.textContent = "Copied Partner Mesh Markdown.";
      } catch {
        note.className = "audit-share-note bad";
        note.textContent = "Clipboard blocked — use Download Mesh (.md).";
      }
    };
    const rows = mesh.edges.map(edge => h("tr", {},
      h("td", { class: "mono" }, edge.from,
        h("span", { class: "audit-mesh-partner", title: edge.to }, `→ ${edge.toOrigin}`),
        edge.name ? h("span", { class: "row-sub" }, edge.name) : null),
      h("td", {}, h("span", { class: `status ${marks[edge.status]}`, title: edge.reason }, edge.status)),
      h("td", {}, edge.peerPolicy),
      h("td", {}, h("span", { class: `status ${recipMark[edge.reciprocity] || "WARN"}`, title: edge.reason }, edge.reciprocity))));
    const providerSuffix = mesh.providerCount > 0 ? ` · ${mesh.providerCount} provider` : "";
    return h("section", { id: "audit-mesh-view", class: "audit-mesh", "aria-labelledby": "audit-mesh-heading" },
      h("div", { class: "audit-mesh-head" },
        h("h3", { id: "audit-mesh-heading" }, "Directed Partner Mesh Matrix"),
        h("span", { class: `status ${mesh.verdict}` }, mesh.verdict)),
      h("div", { class: "audit-mesh-sub" },
        h("p", { class: "fine" }, `${mesh.reachableCount}/${mesh.totalPeers} reachable · ${mesh.mutualCount} mutual${providerSuffix}`),
        h("div", { class: "audit-mesh-actions" },
          h("button", { type: "button", class: "button-outline small", id: "copy-mesh-md", onclick: copyMesh }, "Copy Mesh Markdown"),
          h("button", { type: "button", class: "button-outline small", id: "download-mesh-md", onclick: () => DeskView.download("oaw-partner-mesh.md", markdown, "text/markdown") }, "Download (.md)"),
          h("button", { type: "button", class: "button-outline small", id: "download-mesh-svg", onclick: () => DeskView.download("oaw-partner-mesh.svg", svgText, "image/svg+xml") }, "Export SVG"))),
      note,
      svgEl ? h("div", { id: "audit-mesh-svg", class: "audit-mesh-svg" }, svgEl) : null,
      rows.length ? h("table", { class: "ledger compact audit-mesh-table" },
        h("thead", {}, h("tr", {}, ...["Origin → Partner", "Status", "Policy", "Reciprocity"].map(label => h("th", { scope: "col" }, label)))),
        h("tbody", {}, ...rows)) : h("p", { class: "empty" }, "No HTTPS partner origins probed."));
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  document.getElementById("open-auditor").addEventListener("click", () => AuditorPanel.open());
  const request = AuditorPanel.requested(location.search);
  if (request) {
    AuditorPanel.open(request);
  }
}
