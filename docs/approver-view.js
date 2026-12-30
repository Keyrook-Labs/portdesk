// The persona switch and the Compliance Approver's blind review. In the approver role the
// exporter's workspace is hidden, and every element that held a private value is emptied
// or lifted out of the document until the declarant returns. The review is drawn only
// from approval.js's public projection, and the screen is then searched for private
// values. Approving or holding is a person's action on this page; no agent has a tool for
// it. DOM methods only.
import { App } from "./app.js";
import { ComplianceReview } from "./approval.js";
import { Attestation } from "./attestation.js";
import { ClearanceAudit } from "./clearance-audit.js";
import { CustomsSeal } from "./seal.js";
import { DeskView, h, s } from "./desk-view.js";
import { SlyGuard } from "./sly-guard.js";
import { WirePanel } from "./wire-panel.js";

const $ = id => document.getElementById(id);

// Elements the exporter's role fills with private values. They redraw from state on return.
const REDRAWN = ["vault-rows", "vault-dialog", "preview-box", "wire-body"];
// "Private to you" notes, from the replay and the assistant. They are put back on return.
const NOTES = ".private-note, .ns-private-note";

/**
 * The approver's screen.
 */
export class ApproverView {
  static stash = [];
  static busy = false;
  // {tone, text} for the last decision or audit export.
  static message = null;
  static reason = "";
  // Publisher attestation of this site, checked once.
  static publisher = null;
  // {key, declarant, counter} signature checks of the current seal.
  static checked = null;

  static mount() {
    for (const input of document.querySelectorAll('input[name="persona"]')) {
      input.addEventListener("change", () => input.checked && ApproverView.switchTo(input.value));
    }
    DeskView.openApprover = () => ApproverView.choose("approver");
    App.page.subscribe(() => {
      if (DeskView.role === "approver") {
        ApproverView.render();
      }
    });
  }

  // Choose a role from a button, keeping the switch in step.
  static choose(role) {
    const input = document.querySelector(`input[name="persona"][value="${role}"]`);
    input.checked = true;
    ApproverView.switchTo(role);
    input.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }

  /**
   * :param role: "exporter" or "approver".
   */
  static switchTo(role) {
    if (role === DeskView.role) {
      return;
    }
    DeskView.role = role;
    document.body.dataset.role = role;
    const approver = role === "approver";
    ApproverView.message = null;
    if (approver) {
      ApproverView.withhold();
    }
    for (const node of document.querySelectorAll('[data-view="exporter"]')) {
      node.hidden = approver;
    }
    $("approver").hidden = !approver;
    if (approver) {
      ApproverView.render();
    } else {
      ApproverView.restore();
    }
  }

  static withhold() {
    for (const dialog of document.querySelectorAll("dialog[open]")) {
      dialog.close();
    }
    // A card still waiting for an answer is dropped: nothing was sent.
    WirePanel.consent = null;
    ApproverView.stashNotes();
    ApproverView.noteObserver = new MutationObserver(() => ApproverView.stashNotes());
    for (const id of ["agent-app", "replay"]) {
      const source = $(id);
      if (source) {
        ApproverView.noteObserver.observe(source, { childList: true, subtree: true });
      }
    }
    for (const id of REDRAWN) {
      $(id).replaceChildren();
    }
    $("preview-box").hidden = true;
  }

  static stashNotes() {
    for (const node of document.querySelectorAll(NOTES)) {
      const marker = document.createComment("withheld from the approver");
      node.replaceWith(marker);
      ApproverView.stash.push([marker, node]);
    }
  }

  static restore() {
    ApproverView.noteObserver?.disconnect();
    for (const [marker, node] of ApproverView.stash) {
      marker.replaceWith(node);
    }
    ApproverView.stash = [];
    $("approver").replaceChildren();
    DeskView.render();
    WirePanel.render();
  }

  static check(ok, text, pending = false) {
    const mark = pending
      ? s("circle", { cx: 10, cy: 10, r: 4 })
      : ok ? s("path", { d: "M4 10.5l4 4 8-9" }) : s("path", { d: "M5 5l10 10M15 5L5 15" });
    return h("li", { class: pending ? "pending" : ok ? "ok" : "warn" },
      s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-label": pending ? "Pending" : ok ? "Passed" : "Attention", role: "img" }, mark),
      h("span", {}, text));
  }

  // Verify the seal and the countersignature once for each, then redraw.
  static async verify() {
    const sealed = App.page.sealed;
    const key = sealed ? `${sealed.certificate.signature}:${sealed.countersignature?.signature || ""}` : null;
    if (!key || ApproverView.checked?.key === key) {
      return;
    }
    ApproverView.checked = { key, declarant: null, counter: null };
    const declarant = await App.page.verifySeal();
    const counter = sealed.countersignature ? await CustomsSeal.verifyCountersignature(sealed.countersignature, sealed.certificate, App.page.subtle) : null;
    if (ApproverView.checked.key === key) {
      ApproverView.checked = { key, declarant: declarant.valid, counter: counter?.valid ?? null };
      if (DeskView.role === "approver") {
        ApproverView.render();
      }
    }
  }

  static async attest() {
    if (ApproverView.publisher) {
      return;
    }
    ApproverView.publisher = { state: "checking" };
    ApproverView.publisher = await ClearanceAudit.sitePublisher().catch(() => ({ state: "unchecked" }));
    if (DeskView.role === "approver") {
      ApproverView.render();
    }
  }

  static render() {
    const desk = App.page;
    const facts = ComplianceReview.project(desk);
    const stage = ComplianceReview.STAGES[facts.stage];
    const root = $("approver");
    const focused = root.contains(document.activeElement) ? document.activeElement.id : null;
    const scan = h("p", { class: "approver-scan", id: "approver-scan", role: "status" });
    root.replaceChildren(
      h("header", { class: "approver-head" },
        h("div", {},
          h("p", { class: "form-no" }, "Form PD-R · Blind customs compliance review"),
          h("h1", { id: "approver-heading" }, "Compliance review ", h("span", { class: `state-tag review-${facts.stage}` }, stage.label))),
        h("p", { class: "blind-badge", id: "blind-badge" }, ComplianceReview.BADGE)),
      ApproverView.decision(facts, stage),
      h("div", { class: "approver-grid" },
        ApproverView.filing(facts),
        h("aside", { class: "approver-side", "aria-label": "Verification and withheld data" },
          ApproverView.checks(facts),
          ApproverView.documents(facts),
          ApproverView.withheld(facts, scan))),
    );
    ApproverView.scan(root, facts, scan);
    if (focused) {
      $(focused)?.focus({ preventScroll: true });
    }
    ApproverView.attest();
    ApproverView.verify();
  }

  // Search everything this screen shows for private values.
  static scan(root, facts, line) {
    const texts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      texts.push(walker.currentNode.nodeValue);
    }
    for (const node of root.querySelectorAll("*")) {
      texts.push(...[node.title, node.getAttribute("aria-label"), node.value].filter(value => typeof value === "string" && value));
    }
    const leaks = ComplianceReview.leaks(texts, SlyGuard.ledger(App.page), facts);
    if (leaks.length) {
      root.replaceChildren(h("p", { class: "approver-scan bad", role: "alert" }, "Review withheld because a public field matched an exporter-private value."));
      return;
    }
    line.textContent = "✓ Screen searched: 0 private values. The review is built from public filing facts.";
  }

  static when(iso) {
    return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "—";
  }

  // The summary, the two decisions and what they did.
  static decision(facts, stage) {
    const record = facts.countersignature;
    const summary = {
      awaiting: "Nothing submitted yet. Below is a preview of the draft's public facts; the decisions unlock once the declarant submits it.",
      submitted: `Submitted by ${facts.declarant} · ${ApproverView.when(facts.submittedAt)} · v${facts.submittedVersion} · exporter pays ${facts.totals.exporterPays} under ${facts.incoterm}.`,
      stale: `The declarant changed the filing after submitting v${facts.submittedVersion} (now v${facts.version}). It must be submitted again.`,
      held: `Held: ${facts.holds.at(-1)?.reason}. Waiting for the declarant to submit it again.`,
      sealed: `Sealed by ${facts.declarant} · filing ${facts.filingId} · exporter pays ${facts.totals.exporterPays} under ${facts.incoterm}.`,
      "held-sealed": `Sealed filing ${facts.filingId} is held: ${record?.reason}.`,
      approved: `Filing ${facts.filingId} approved and countersigned.`,
    }[facts.stage];
    const select = h("select", { id: "hold-reason", disabled: !stage.hold, onchange: event => { ApproverView.reason = event.target.value; } },
      h("option", { value: "" }, "Choose a hold reason…"),
      ...ComplianceReview.HOLD_REASONS.map(reason => h("option", { value: reason, selected: reason === ApproverView.reason }, reason)));
    const switchBack = !stage.approve && facts.stage !== "approved"
      ? h("button", { type: "button", class: "link-button", id: "approver-back", onclick: () => ApproverView.choose("exporter") }, "Switch to Exporter Declarant →")
      : null;
    const actions = facts.stage === "approved"
      ? ApproverView.record(record)
      : h("div", { class: "approver-actions" },
        h("button", { type: "button", class: "button-crimson", id: "approve-filing", disabled: !stage.approve || ApproverView.busy, onclick: () => ApproverView.approve() }, "Approve & Countersign Seal"),
        h("span", { class: "hold-group" },
          h("label", { class: "visually-hidden", for: "hold-reason" }, "Reason for the hold"),
          select,
          h("button", { type: "button", class: "button-outline", id: "hold-filing", disabled: !stage.hold || ApproverView.busy, onclick: () => ApproverView.hold() }, "Hold for Inspection")),
        switchBack);
    return h("section", { class: `approver-decision ${facts.stage}`, "aria-label": "Decision" },
      h("p", { class: "approver-summary" }, summary),
      actions,
      facts.stage === "held-sealed" ? ApproverView.record(record) : null,
      h("p", { class: `approver-status ${ApproverView.message?.tone || ""}`, id: "approver-status", role: "status" }, ApproverView.message?.text));
  }

  // The signed countersignature, and the certificate and audit that carry it.
  static record(record) {
    const checked = ApproverView.checked?.counter;
    return h("div", { class: "countersign-record" },
      h("p", { class: "countersign-stamp" }, record.decision === "held" ? "HELD FOR INSPECTION · COMPLIANCE APPROVER" : "COUNTERSIGNED · COMPLIANCE APPROVER"),
      h("dl", { class: "kv" },
        h("dt", {}, "Decided"), h("dd", { class: "mono" }, ApproverView.when(record.decidedAt)),
        h("dt", {}, "Signature"), h("dd", { class: "mono" }, `ECDSA P-256 ${checked ? "verified" : checked === false ? "FAILED" : "checking"} · ${record.signature.slice(0, 20)}…`),
        h("dt", {}, "Approver key"), h("dd", { class: "mono" }, `${Attestation.fingerprint(record.publicKey).slice(0, 27)}…`)),
      h("div", { class: "row" },
        h("button", { type: "button", class: "button-outline small", id: "approver-certificate", onclick: () => DeskView.downloadCertificate(App.page.sealed) }, "Download certificate (.json)"),
        h("button", { type: "button", class: "button-outline small", id: "approver-audit", onclick: () => ApproverView.exportAudit() }, "Export Audit (.md)")));
  }

  // The customs facts: corridor, HS lines, the agreement saving and the freight quote.
  static filing(facts) {
    const fact = (label, value) => h("div", { class: "approver-fact" }, h("span", { class: "bl-label" }, label), h("span", { class: "bl-value" }, value));
    const quote = facts.quote;
    return h("div", { class: "approver-main" },
      h("div", { class: "approver-facts" },
        fact("Exporter", facts.exporter),
        fact("Corridor", `${facts.corridor} · ${facts.destination}`),
        fact("Incoterm 2020", facts.incoterm),
        fact("Preference", facts.agreement)),
      h("table", { class: "ledger approver-lines" },
        h("caption", { class: "visually-hidden" }, "Declared cargo lines"),
        h("thead", {}, h("tr", {}, ...["HS code", "Goods", "Qty"].map(text => h("th", { scope: "col" }, text)), ...["Invoice value", "Rate", "Duty"].map(text => h("th", { scope: "col", class: "num" }, text)))),
        h("tbody", {}, ...facts.lines.map(line => h("tr", {},
          h("td", { class: "mono" }, line.hsCode),
          h("td", {}, line.name, h("span", { class: "row-sub mono" }, line.sku)),
          h("td", { class: "mono" }, line.quantity.toLocaleString("en-US")),
          h("td", { class: "num mono" }, line.invoiceValue),
          h("td", { class: "num mono" }, line.rate, h("span", { class: "row-sub" }, line.rateBasis)),
          h("td", { class: "num mono" }, line.duty))))),
      h("p", { class: "approver-totals" }, `Goods ${facts.totals.goodsValue} · import duties ${facts.totals.duties} · import VAT ${facts.totals.importVat} · valuation basis ${facts.valuationBasis}`),
      h("p", { class: `fta-savings${facts.saving.applies ? " on" : ""}` }, h("span", { class: "fta-label" }, "FTA saving vs MFN"), facts.saving.text),
      facts.stressEnvelope ? h("div", { class: "approver-stress", id: "approver-stress" },
        h("p", { class: "approver-stress-head" },
          h("strong", {}, `Downside stress envelope (${facts.stressEnvelope.scenario})`),
          h("span", { class: "mono" }, "public facts only")),
        h("div", { class: "approver-stress-grid mono" },
          h("span", {}, `Exporter (${facts.stressEnvelope.incoterm}): `, h("strong", {}, facts.stressEnvelope.exporterPayable), ` (${facts.stressEnvelope.exporterDelta})`),
          h("span", {}, "Landed: ", h("strong", {}, facts.stressEnvelope.landedTotal), ` (${facts.stressEnvelope.landedDelta})`),
          h("span", {}, `Customs (${facts.stressEnvelope.currency}): `, h("strong", {}, facts.stressEnvelope.customsLocal)),
          h("span", {}, "FTA buffer: ", h("strong", {}, facts.stressEnvelope.ftaCushion)))) : null,
      h("div", { class: "approver-quote" },
        h("p", { class: "approver-quote-head" }, h("strong", {}, "HarborQuote freight"), quote ? h("span", { class: "mono" }, quote.quoteId) : null),
        quote
          ? h("p", {}, `${quote.total} · ${quote.equipment} · ${quote.carrier} · ${quote.transitDays} d transit · valid to ${quote.validUntil}`)
          : h("p", { class: "empty" }, "No freight quote attached yet."),
        quote ? h("p", { class: `quote-provenance ${quote.status === "bridge-verified" ? "bridged" : "external"}` }, quote.provenance) : null));
  }

  static checks(facts) {
    const publisher = ApproverView.publisher?.state || "checking";
    const quote = facts.quote;
    const sealed = Boolean(App.page.sealed);
    const checked = ApproverView.checked;
    const beacon = WirePanel.beaconSummary();
    return h("section", { class: "approver-checks", "aria-labelledby": "approver-checks-heading" },
      h("h3", { id: "approver-checks-heading" }, "Verification"),
      h("ul", { class: "checks" },
        ApproverView.check(publisher === "verified", publisher === "verified" ? "PortDesk publisher attestation verified · ECDSA P-256" : publisher === "checking" ? "Checking PortDesk's publisher attestation…" : `PortDesk attestation: ${ClearanceAudit.PUBLISHER_STATES[publisher] || publisher}`, publisher === "checking"),
        quote
          ? ApproverView.check(quote.status === "bridge-verified" && !quote.problems.length, quote.status === "bridge-verified" ? "Freight quote Bridge-Verified from HarborQuote" : "Freight quote: format and digest checked only")
          : ApproverView.check(false, "No freight quote yet", true),
        sealed
          ? ApproverView.check(checked?.declarant === true, { true: "Declarant seal verified · ECDSA P-256 over SHA-256", false: "Declarant seal FAILED verification" }[checked?.declarant] || "Checking the declarant seal…", typeof checked?.declarant !== "boolean")
          : ApproverView.check(false, "Declarant seal: made when you approve", true),
        facts.taxIdCommitment ? ApproverView.check(true, `Tax ID committed as SHA-256 ${facts.taxIdCommitment.slice(0, 12)}…`) : null,
        beacon ? ApproverView.check(beacon.ok, beacon.text) : null));
  }

  static documents(facts) {
    const onFile = facts.documents.filter(doc => doc.onFile).length;
    return h("section", { class: "approver-documents", "aria-labelledby": "approver-documents-heading" },
      h("h3", { id: "approver-documents-heading" }, `Documents · ${onFile} of ${facts.documents.length} on file`),
      h("ul", { class: "checks" }, ...facts.documents.map(doc => ApproverView.check(doc.onFile, doc.title, !doc.onFile))));
  }

  static withheld(facts, scan) {
    return h("section", { class: "approver-withheld", "aria-labelledby": "approver-withheld-heading" },
      h("h3", { id: "approver-withheld-heading" }, "Withheld from this view"),
      h("dl", { class: "withheld" }, ...ComplianceReview.WITHHELD.flatMap(item => [
        h("dt", { class: "mono" }, item.key),
        h("dd", {}, h("span", { class: "redacted", role: "img", "aria-label": `${item.label}: withheld` }), h("span", { class: "why" }, item.why)),
      ])),
      scan);
  }

  static say(tone, text) {
    ApproverView.message = { tone, text };
    const line = $("approver-status");
    if (line) {
      line.className = `approver-status ${tone}`;
      line.textContent = text;
    }
  }

  /**
   * Confirm in a dialog, then seal as submitted (or take the existing seal) and
   * countersign it.
   */
  static async approve() {
    if (ApproverView.busy) {
      return;
    }
    const desk = App.page;
    const facts = ComplianceReview.project(desk);
    if (!ComplianceReview.STAGES[facts.stage].approve) {
      return;
    }
    const version = desk.version;
    const submission = desk.review.submission;
    const { AssistantMount } = await import("./site.js");
    const confirmed = await new Promise(resolve => AssistantMount.openDialog({
      title: "Approve and countersign this filing?",
      sentence: desk.sealed
        ? "PortDesk will countersign the declarant's seal with your approver key. It cannot be undone."
        : "PortDesk will seal the filing as the declarant submitted it, then countersign that seal with your approver key. It cannot be undone.",
      confirm: "Approve & countersign",
      decline: "Keep reviewing",
      details: {
        "Declarant": facts.declarant,
        "Lane": `${facts.corridor}, ${facts.incoterm}`,
        "HS codes": [...new Set(facts.lines.map(line => line.hsCode))].join(", "),
        "Exporter pays": facts.totals.exporterPays,
        "Freight provenance": facts.quote?.provenance,
        "Documents on file": `${facts.documents.filter(doc => doc.onFile).length} of ${facts.documents.length}`,
      },
      exact: `countersign by the compliance approver on ${location.origin}\n${JSON.stringify({ decision: "approved", filingVersion: version }, null, 2)}`,
    }, resolve));
    if (!confirmed) {
      return;
    }
    if (DeskView.role !== "approver" || desk.version !== version || desk.review.submission !== submission) {
      ApproverView.say("bad", "The filing changed while you were deciding, so nothing was signed.");
      return;
    }
    await ApproverView.decide(() => desk.approveFiling(), result => `Countersigned ${result.filingId} at ${ApproverView.when(result.decidedAt)}.`);
  }

  static async hold() {
    if (!ApproverView.reason) {
      ApproverView.say("warn", "Choose a reason before holding the filing.");
      $("hold-reason").focus();
      return;
    }
    const reason = ApproverView.reason;
    await ApproverView.decide(() => App.page.holdFiling({ reason }), () => `Held for inspection: ${reason}.`);
  }

  static async decide(action, success) {
    ApproverView.busy = true;
    ApproverView.say("", "Signing…");
    try {
      const result = await action();
      ApproverView.message = result.ok ? { tone: "ok", text: success(result) } : { tone: "bad", text: result.reason };
    } catch (error) {
      ApproverView.message = { tone: "bad", text: `Nothing was recorded: ${error.message}` };
    } finally {
      ApproverView.busy = false;
    }
    ApproverView.reason = "";
      if (DeskView.role === "approver") {
        ApproverView.render();
      }
  }

  static async exportAudit() {
    const sealed = App.page.sealed;
    await DeskView.exportAudit(() => CustomsSeal.exportBundle(sealed, App.page.subtle), (tone, text) => ApproverView.say(tone, text), DeskView.evidence());
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  ApproverView.mount();
}
