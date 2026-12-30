// Renders App.page into the page and wires the page's own controls to the same
// operations the assistant calls. Built with DOM methods only (no innerHTML), so it works
// under a Trusted Types policy.
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";
import { CustomsSeal } from "./seal.js";
import { Digest } from "./digest.js";
import { FxRates } from "./fx-rates.js";
import { ClearanceJourney } from "./journey.js";
import { SealTamper } from "./seal-tamper.js";
import { ClearanceAudit } from "./clearance-audit.js";
import { ComplianceReview } from "./approval.js";
import { SlyGuard } from "./sly-guard.js";

/**
 * Create an element with properties and children.
 *
 * :param tag: The tag name.
 * :param props: Properties; "class" sets className, "on*" adds listeners, others attributes.
 * :param children: Strings or nodes.
 * :return: The element.
 */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key === "class") {
      node.className = value;
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2), value);
    } else if (key in node && typeof value !== "string") {
      node[key] = value;
    } else {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child instanceof Node ? child : String(child));
    }
  }
  return node;
}

const $ = id => document.getElementById(id);

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Create an SVG element with attributes and children.
 *
 * :param tag: The SVG tag name.
 * :param attrs: Attributes.
 * :param children: Strings or nodes.
 * :return: The element.
 */
export function s(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined && value !== false) {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child instanceof Node ? child : String(child));
    }
  }
  return node;
}

// Airport names for the air lane, keyed by the IATA codes in CustomsData.
const AIRPORTS = { SGN: "Tan Son Nhat", LAX: "Los Angeles", AMS: "Amsterdam Schiphol", NRT: "Tokyo Narita", SIN: "Singapore Changi", LHR: "London Heathrow" };
const MODE_NAMES = { OCEAN: "Ocean FCL", LCL: "Ocean LCL", AIR: "Air" };
const STEP_TARGETS = { cargo: "cargo-block", freight: "freight", documents: "documents", seal: "seal" };

/**
 * The PortDesk view.
 */
export class DeskView {
  // What the Cross-Origin Wire measured, for the audit export. wire-panel.js sets it.
  static evidence = () => null;
  // "exporter" or "approver". approver-view.js switches it, and while it is "approver"
  // this view draws only the masthead, so no private value returns to the page.
  static role = "exporter";
  // Switches to the approver's screen. approver-view.js sets it.
  static openApprover = () => {};
  // In-tab FX & freight sensitivity sliders (never mutates desk.filing or any sealed certificate).
  static stress = { fxShockPct: 0, freightShockPct: 0 };

  /**
   * Render now, re-render on every change, and wire the controls.
   *
   * :param desk: App.page.
   */
  static mount(desk) {
    DeskView.desk = desk;
    DeskView.buildCorridors();
    DeskView.buildJourney();
    DeskView.buildLoad();
    $("add-sku").replaceChildren(...CustomsData.SKUS.map(sku => h("option", { value: sku.id }, `${sku.id} — ${sku.name}`)));
    $("dataset-id").textContent = CustomsData.DATASET;
    $("footer-dataset").textContent = CustomsData.DATASET;
    $("add-line-form").addEventListener("submit", DeskView.onAddLine);
    $("seal-form").addEventListener("submit", DeskView.onSeal);
    $("preview-button").addEventListener("click", DeskView.onPreview);
    $("submit-approval").addEventListener("click", DeskView.onSubmitApproval);
    $("vault-edit").addEventListener("click", DeskView.openVault);
    // Any downloaded certificate can be checked here, before or after sealing.
    $("cert-file-button").addEventListener("click", () => $("cert-file").click());
    $("byte-drill-button").addEventListener("click", () => DeskView.runByteDrill());
    $("cert-file").addEventListener("change", async event => {
      const [file] = event.target.files;
      if (file) {
        await DeskView.verifyExternal(file);
      }
      event.target.value = "";
    });
    // The mode picker decides what a quote request would send, so the lane and the
    // privacy boundary follow it before anything is requested.
    $("freight-mode").addEventListener("change", () => DeskView.render());
    $("stress-fx")?.addEventListener("input", event => {
      DeskView.stress.fxShockPct = Number(event.target.value);
      DeskView.renderStress();
    });
    $("stress-freight")?.addEventListener("input", event => {
      DeskView.stress.freightShockPct = Number(event.target.value);
      DeskView.renderStress();
    });
    $("stress-copy")?.addEventListener("click", async () => {
      const status = $("stress-copy-status");
      const memo = CustomsEngine.stressMemo(DeskView.desk.filing, DeskView.stress);
      const leaks = ComplianceReview.leaks([memo], SlyGuard.ledger(DeskView.desk), ComplianceReview.project(DeskView.desk));
      if (leaks.length) {
        if (status) status.textContent = "Blocked: memo matched a private sly_data value.";
        return;
      }
      try {
        await navigator.clipboard.writeText(memo);
        if (status) status.textContent = "✓ Sensitivity memo copied (0 private sly_data fields).";
      } catch {
        if (status) status.textContent = "Clipboard unavailable in this browser; select figures directly.";
      }
    });
    $("stress-reset")?.addEventListener("click", () => {
      DeskView.stress = { fxShockPct: 0, freightShockPct: 0 };
      if ($("stress-fx")) $("stress-fx").value = "0";
      if ($("stress-freight")) $("stress-freight").value = "0";
      if ($("stress-copy-status")) $("stress-copy-status").textContent = "";
      DeskView.renderStress();
    });
    desk.subscribe(() => DeskView.render());
    // Fetch the ECB rates once; the ledger shows the labelled fallback until they arrive.
    FxRates.subscribe(() => DeskView.render());
    DeskView.render();
    FxRates.load();
  }

  static render() {
    const desk = DeskView.desk;
    const state = desk.getExportState();
    DeskView.renderMeta(state);
    if (DeskView.role === "approver") {
      return;
    }
    DeskView.renderCorridors(state);
    DeskView.renderRoute(state);
    DeskView.renderFields(state);
    DeskView.renderCargo(state);
    DeskView.renderComputed(state);
    DeskView.renderFreight(state);
    DeskView.renderDocuments(state);
    DeskView.renderFirewall(state);
    DeskView.renderSealBand(state);
    DeskView.renderSeal(state);
    DeskView.syncByteDrill();
    DeskView.syncTamperLab();
    DeskView.renderJourney(state);
    // Sealing makes open guidance for the earlier steps out of date.
    const sealed = state.status === "sealed";
    if (sealed && !DeskView.wasSealed && DeskView.focusStep !== "seal") {
      DeskView.focusStep = null;
    }
    DeskView.wasSealed = sealed;
    DeskView.renderStepCue();
  }

  /**
   * The four export-lane presets in Form PD-1's head, built once.
   */
  static buildCorridors() {
    $("corridor-list").replaceChildren(...CustomsData.CORRIDORS.map(lane => h("button", { type: "button", class: "corridor", "data-corridor": lane.id, "aria-pressed": "false", title: lane.summary, onclick: () => DeskView.loadCorridor(lane.id) },
      h("span", { class: "corridor-name" }, lane.name),
      h("span", { class: "corridor-terms" }, `(${lane.terms})`))));
    $("corridor-new").addEventListener("click", () => DeskView.desk.startNewFiling());
  }

  /**
   * Press the lane the filing matches. A sealed filing is locked, like its other fields.
   *
   * :param state: The export state.
   */
  static renderCorridors(state) {
    const active = DeskView.desk.activeCorridor();
    const locked = state.status === "sealed";
    for (const button of $("corridor-list").querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.corridor === active));
      button.disabled = locked;
    }
    $("corridor-locked").hidden = !locked;
  }

  /**
   * Replace the draft with an export lane and clear what belonged to the old draft.
   *
   * :param id: A corridor id.
   */
  static loadCorridor(id) {
    // Every lane is full-container ocean freight.
    $("freight-mode").value = "OCEAN";
    for (const errorId of ["cargo-error", "freight-error", "seal-error"]) {
      $(errorId).textContent = "";
    }
    $("preview-box").hidden = true;
    $("ack-margin").checked = false;
    DeskView.focusStep = null;
    DeskView.desk.loadCorridor(id);
  }

  /**
   * The four journey buttons, built once so keyboard focus survives re-renders.
   */
  static buildJourney() {
    $("journey-steps").replaceChildren(...Object.keys(STEP_TARGETS).map(id => h("li", { "data-step": id },
      h("button", { type: "button", onclick: () => DeskView.goToStep(id) },
        h("span", { class: "journey-mark" }),
        h("span", { class: "journey-text" },
          h("span", { class: "journey-title" }),
          h("span", { class: "journey-status" }),
          h("span", { class: "journey-ref mono" }))))));
  }

  static renderJourney(state) {
    const journey = ClearanceJourney.steps(state);
    DeskView.journey = journey;
    for (const step of journey.steps) {
      const item = $("journey-steps").querySelector(`[data-step="${step.id}"]`);
      const current = step.id === journey.next;
      item.className = `${step.tone}${current ? " current" : ""}`;
      const button = item.firstChild;
      if (current) {
        button.setAttribute("aria-current", "step");
      } else {
        button.removeAttribute("aria-current");
      }
      button.querySelector(".journey-mark").replaceChildren(DeskView.journeyMark(step));
      button.querySelector(".journey-title").textContent = step.title;
      button.querySelector(".journey-status").textContent = step.status;
      button.querySelector(".journey-ref").textContent = step.ref;
    }
    const next = journey.steps.find(step => step.id === journey.next);
    const lead = next.done ? "Ready:" : `Next · ${next.number}. ${next.title}`;
    const cue = $("journey-cue");
    // Rewrite only on a change, so screen readers hear each next step once.
    if (cue.dataset.text !== `${lead} ${next.hint}`) {
      cue.dataset.text = `${lead} ${next.hint}`;
      cue.replaceChildren(h("strong", {}, lead), ` — ${next.hint} `,
        h("button", { type: "button", class: "link-button", onclick: () => DeskView.goToStep(next.id) }, "Jump →"));
    }
  }

  /**
   * A step's mark: its number, a tick when done, or the crimson seal once sealed.
   *
   * :param step: A step from ClearanceJourney.steps().
   * :return: A string or an SVG element.
   */
  static journeyMark(step) {
    if (step.tone === "sealed") {
      return s("svg", { viewBox: "0 0 24 24", "aria-label": "Sealed", role: "img" },
        s("circle", { cx: 12, cy: 12, r: 10.5, class: "mark-ring" }),
        s("circle", { cx: 12, cy: 12, r: 7.5, class: "mark-ring dashed" }),
        s("path", { d: "M8.2 12.3l2.6 2.6 5-5.6", class: "mark-tick" }));
    }
    if (step.done) {
      return s("svg", { viewBox: "0 0 20 20", "aria-label": "Done", role: "img" }, s("path", { d: "M5 10.5l3.4 3.4L15.2 6.4", class: "mark-tick" }));
    }
    return String(step.number);
  }

  static stepTarget(id) {
    return id === "seal" && DeskView.desk.sealed ? $("seal-band") : $(STEP_TARGETS[id]);
  }

  /**
   * Scroll to a step's section, highlight it and show what to do there.
   *
   * :param id: "cargo", "freight", "documents" or "seal".
   */
  static goToStep(id) {
    DeskView.focusStep = id;
    DeskView.renderStepCue();
    const target = DeskView.stepTarget(id);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const block = target.offsetHeight > window.innerHeight * 0.8 ? "start" : "center";
    target.scrollIntoView({ behavior: still ? "auto" : "smooth", block });
    target.classList.remove("journey-flash");
    void target.offsetWidth;
    target.classList.add("journey-flash");
    clearTimeout(DeskView.flashTimer);
    DeskView.flashTimer = setTimeout(() => target.classList.remove("journey-flash"), 2200);
    target.querySelector(".step-cue")?.focus({ preventScroll: true });
  }

  /**
   * The guidance cue inside the section of the chosen step. It follows the filing, so it
   * turns to "done" and offers the next step as the visitor works.
   */
  static renderStepCue() {
    for (const old of document.querySelectorAll(".step-cue")) {
      old.remove();
    }
    const id = DeskView.focusStep;
    if (!id || !DeskView.journey) {
      return;
    }
    const step = DeskView.journey.steps.find(entry => entry.id === id);
    const next = DeskView.journey.steps.find(entry => entry.id === DeskView.journey.next);
    const jump = step.done ? !next.done && next : next.number < step.number && next;
    const close = () => {
      DeskView.focusStep = null;
      DeskView.renderStepCue();
    };
    const label = step.done
      ? `Step ${step.number} of 4 · ${step.title} · done`
      : `${step === next ? "Next step" : "Step"} · ${step.number} of 4 · ${step.title}`;
    const cue = h("div", { class: `step-cue ${step.tone}`, tabindex: "-1" },
      h("p", {},
        h("span", { class: "step-cue-label" }, label),
        step.hint),
      jump ? h("button", { type: "button", class: "button-outline small", onclick: () => DeskView.goToStep(jump.id) }, `${step.done ? "Next" : "First"}: ${jump.title} →`) : null,
      h("button", { type: "button", class: "icon-button", "aria-label": "Close guidance", onclick: close }, "×"));
    const target = DeskView.stepTarget(id);
    const head = target.querySelector(":scope > .card-head");
    if (head) {
      head.after(cue);
    } else {
      target.prepend(cue);
    }
  }

  static renderMeta(state) {
    const item = (label, value, cls) => [h("dt", {}, label), h("dd", { class: cls }, value)];
    $("filing-meta").replaceChildren(
      ...item("Filing", state.seal ? state.seal.filingId : "PD-DRAFT", "mono"),
      ...item("Version", `v${state.version}`, "mono"),
      ...item("Today", state.todayLabel),
      ...item("Lane", `VNCLI → ${state.destinationPort.split(" ")[0]}`, "mono"),
    );
    const tag = $("filing-state");
    const sealed = state.status === "sealed";
    const held = state.complianceReview?.onHold;
    tag.textContent = held ? "Held" : sealed ? "Sealed" : state.complianceReview?.status === "submitted" ? "In review" : "Draft";
    tag.classList.toggle("sealed", sealed || held);
  }

  static renderFields(state) {
    const desk = DeskView.desk;
    const locked = state.status === "sealed";
    const field = (label, ...control) => h("div", { class: "bl-field" }, h("span", { class: "bl-label" }, label), ...control);
    const destination = h("select", { id: "destination", disabled: locked, onchange: event => DeskView.apply({ destination: event.target.value }, "cargo-error") },
      ...Object.entries(CustomsData.DESTINATIONS).map(([key, lane]) => h("option", { value: key, selected: key === state.destination }, `${key} · ${lane.portName}`)));
    const incoterms = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Incoterm" },
      ...["FOB", "CIF", "DDP"].map(term => h("label", { class: term === state.incoterm ? "on" : "" },
        h("input", { type: "radio", name: "incoterm", value: term, checked: term === state.incoterm, disabled: locked, onchange: () => DeskView.apply({ incoterm: term }, "cargo-error") }), term)));
    const lane = CustomsData.DESTINATIONS[state.destination];
    const claim = h("label", { class: "check" },
      h("input", { type: "checkbox", checked: state.claimPreference, disabled: locked || !lane.fta, onchange: event => DeskView.apply({ claimPreference: event.target.checked }, "cargo-error") }),
      lane.fta ? `Claim ${lane.fta} rates` : "No agreement with the US");
    const destinationLabel = h("label", { for: "destination", class: "bl-label" }, "Destination");
    $("bl-fields").replaceChildren(
      field("Shipper", h("span", { class: "bl-value" }, state.exporter.name), h("span", { class: "bl-sub" }, state.exporter.city)),
      field("Port of loading", h("span", { class: "bl-value mono" }, "VNCLI"), h("span", { class: "bl-sub" }, CustomsData.EXPORTER.originPortName)),
      h("div", { class: "bl-field" }, destinationLabel, destination, h("span", { class: "bl-sub" }, `${lane.port} · valuation basis ${state.valuationBasis}`)),
      field("Incoterm 2020", incoterms, h("span", { class: "bl-sub" }, state.incotermMeaning)),
      field("Preference", claim, h("span", { class: "bl-sub" }, lane.fta ? lane.originDoc : "MFN rates apply")),
    );
    void desk;
  }

  static renderCargo(state) {
    const locked = state.status === "sealed";
    const rows = state.lines.map(line => h("tr", {},
      h("td", { class: "mono" }, line.sku),
      h("td", {}, line.name, h("span", { class: "row-sub" }, line.temperature)),
      h("td", { class: "mono" }, line.hsCode),
      h("td", { class: "num" }, h("input", {
        type: "number", min: "0", max: "100000", step: "1", value: String(line.quantity), class: "qty", disabled: locked,
        "aria-label": `Quantity of ${line.sku}`, "data-sku": line.sku, oninput: DeskView.previewLoad,
        onchange: event => DeskView.apply({ lines: [{ sku: line.sku, quantity: Number.parseInt(event.target.value, 10) || 0 }] }, "cargo-error"),
      }), h("span", { class: "row-sub" }, line.unit)),
      h("td", { class: "num mono" }, line.unitPrice),
      h("td", { class: "num mono" }, line.lineValue),
      h("td", {}, h("button", { type: "button", class: "icon-button", disabled: locked, "aria-label": `Remove ${line.sku}`, onclick: () => DeskView.apply({ lines: [{ sku: line.sku, quantity: 0 }] }, "cargo-error") }, "×")),
    ));
    if (!rows.length) {
      rows.push(h("tr", {}, h("td", { colspan: "7", class: "empty" }, "No cargo on this manifest yet.")));
    }
    $("cargo-rows").replaceChildren(...rows);
    $("add-line-form").hidden = locked;
    if (state.shipment.problem) {
      DeskView.renderLoad(null, state.shipment.problem);
      return;
    }
    DeskView.renderLoad(state.lines.length ? state.shipment : null);
  }

  /**
   * The load strip's parts, built once so the bars animate as the quantities change.
   */
  static buildLoad() {
    const gauge = (id, label) => h("div", { class: "gauge", "data-gauge": id },
      h("span", { class: "gauge-label" }, label),
      h("span", { class: "gauge-track", role: "meter", "aria-label": `${label} of one box`, "aria-valuemin": "0", "aria-valuemax": "100" },
        h("span", { class: "gauge-fill" }),
        h("span", { class: "gauge-excess" }),
        h("span", { class: "gauge-limit" })),
      h("span", { class: "gauge-value mono" }));
    $("load-strip").replaceChildren(
      h("div", { class: "load-head" }, h("p", { class: "load-title" }), h("p", { class: "load-sum" })),
      gauge("payload", "Payload"),
      gauge("cube", "Cube"),
      h("p", { class: "split-alert", role: "status" }));
  }

  /**
   * Payload and cube against one box, with a split alert when either is over.
   *
   * :param shipment: {grossKg, volumeM3, cargoClass}, or null for no load to show.
   * :param problem: Why there is no load, when the lines cannot ship together.
   */
  static renderLoad(shipment, problem) {
    const strip = $("load-strip");
    const title = strip.querySelector(".load-title");
    const alert = strip.querySelector(".split-alert");
    strip.classList.toggle("empty", !shipment);
    title.classList.toggle("form-error", Boolean(problem));
    if (!shipment) {
      title.textContent = problem || "Container load: add cargo to see payload and cube.";
      alert.replaceChildren();
      return;
    }
    const load = CustomsEngine.containerLoad(shipment);
    const number = value => value.toLocaleString("en-US");
    title.replaceChildren("Container load · one ", h("strong", {}, `${load.equipmentLabel} (${load.equipment})`));
    strip.querySelector(".load-sum").replaceChildren(
      h("span", { class: "mono" }, `${number(load.grossKg)} kg`), " gross · ",
      h("span", { class: "mono" }, `${load.volumeM3} m³`), ` · ${shipment.cargoClass} · plan `,
      h("strong", {}, `${load.containers} × ${load.equipment}`));
    const fill = (id, pct, over, text) => {
      const gauge = strip.querySelector(`[data-gauge="${id}"]`);
      // Past 100% the bar rescales, so the limit mark moves left and the excess shows.
      const scale = Math.max(100, pct);
      gauge.classList.toggle("over", over);
      gauge.style.setProperty("--quarter", `${2500 / scale}%`);
      gauge.querySelector(".gauge-fill").style.width = `${(Math.min(pct, 100) / scale) * 100}%`;
      const excess = gauge.querySelector(".gauge-excess");
      excess.style.left = `${(100 / scale) * 100}%`;
      excess.style.width = `${(Math.max(0, pct - 100) / scale) * 100}%`;
      gauge.querySelector(".gauge-limit").style.left = `${(100 / scale) * 100}%`;
      const track = gauge.querySelector(".gauge-track");
      track.setAttribute("aria-valuenow", String(Math.min(100, pct)));
      track.setAttribute("aria-valuetext", `${pct}%, ${text}`);
      gauge.querySelector(".gauge-value").replaceChildren(h("strong", {}, `${pct}%`), ` · ${text}`);
    };
    fill("payload", load.payloadPct, load.overPayload, `${number(load.grossKg)} / ${number(load.maxPayloadKg)} kg`);
    fill("cube", load.cubePct, load.overCube, `${number(load.volumeM3)} / ${number(load.usableM3)} m³`);
    alert.className = `split-alert ${load.overPayload ? "crimson" : "amber"}`;
    if (load.containers === 1) {
      alert.replaceChildren();
      return;
    }
    const causes = [load.overPayload && "payload", load.overCube && "cube"].filter(Boolean).join(" and ");
    alert.replaceChildren(
      h("strong", {}, `Split to ${load.containers}×${load.equipment}`),
      ` Over one box's ${causes} limit. Split evenly, each box carries ${load.splitPayloadPct}% payload and ${load.splitCubePct}% cube.`);
  }

  /**
   * Show the load for the quantities as typed, before the change is applied.
   */
  static previewLoad() {
    const inputs = [...document.querySelectorAll("#cargo-rows input.qty")];
    const lines = inputs.map(input => ({ sku: input.dataset.sku, quantity: Number(input.value) }));
    if (inputs.some(input => input.value === "") || lines.some(line => !Number.isInteger(line.quantity) || line.quantity < 0)) {
      return;
    }
    const kept = lines.filter(line => line.quantity > 0);
    const profile = CustomsEngine.profile(kept);
    if (profile.ok) {
      DeskView.renderLoad(kept.length ? profile : null);
    }
  }

  static renderComputed(state) {
    const desk = DeskView.desk;
    const computed = CustomsEngine.compute(desk.filing);
    const currency = FxRates.CURRENCY_BY_DESTINATION[state.destination];
    // Off the US lane, each amount also shows in the currency the destination settles in.
    const local = cents => (currency === "USD" ? null : h("span", { class: "row-sub mono" }, FxRates.money(cents, currency)));
    $("duty-rows").replaceChildren(...computed.lines.map(line => h("tr", {},
      h("td", {}, h("span", { class: "mono" }, line.sku), h("span", { class: "row-sub" }, `${line.quantity.toLocaleString("en-US")} × ${line.unit}`)),
      h("td", { class: "mono" }, line.hsCode),
      h("td", {}, h("span", { class: "mono" }, line.rate), h("span", { class: "row-sub" }, line.rateBasis)),
      h("td", { class: "num mono" }, line.customsValue),
      h("td", { class: "num mono" }, line.duty, local(line.dutyCents)),
      h("td", { class: "num mono" }, line.importVat, local(line.importVatCents)),
    )));
    $("breakdown-rows").replaceChildren(...computed.breakdown.map(row => h("tr", { class: row.paidBy === "exporter" ? "mine" : "theirs" },
      h("td", {}, row.item),
      h("td", {}, h("span", { class: `payer ${row.paidBy}` }, row.paidBy)),
      h("td", { class: "num mono" }, row.amount, row.amountCents ? local(row.amountCents) : null),
    )));
    $("payable-label").textContent = `Exporter pays under ${state.incoterm}`;
    const total = $("payable-total");
    if (state.freightQuote) {
      total.replaceChildren(`${computed.totalPayable} USD`,
        currency === "USD" ? null : h("span", { class: "total-local" }, ` · ${FxRates.money(computed.totalPayableCents, currency)}`));
    } else {
      total.replaceChildren("needs a freight quote");
    }
    total.classList.toggle("pending", !state.freightQuote);
    $("duty-note").textContent = `${state.valuationBasis === "CIF" ? "CIF duty basis (goods + freight + ins.)" : "FOB duty basis (+ US MPF/HMF)"} · Goods ${computed.goodsValue}`;
    DeskView.renderCostVisual(state, computed, currency);
    DeskView.renderFx(state, computed);
    DeskView.renderDecision(state);
  }

  /**
   * Visual landed-cost KPI strip + proportional stacked composition SVG at the top of Schedule D.
   * Built strictly with h()/s() DOM helpers (Trusted Types safe, zero innerHTML).
   */
  static renderCostVisual(state, computed, currency) {
    const box = $("cost-visual");
    if (!box) return;
    const freightCents = (computed.mainFreightCents || 0) + (computed.insuranceCents || 0);
    const taxCents = (computed.dutiesCents || 0) + (computed.feesCents || 0) + (computed.importVatCents || 0);
    const fta = CustomsEngine.ftaSavings(DeskView.desk.filing);
    const segments = [
      { id: "goods", label: "Goods", cents: computed.goodsValueCents || 0, color: "#141C24" },
      { id: "freight", label: "Freight & ins.", cents: freightCents, color: "#0D7366" },
      { id: "duty", label: "Duty & fees", cents: (computed.dutiesCents || 0) + (computed.feesCents || 0), color: "#A0601A" },
      { id: "vat", label: "Import VAT", cents: computed.importVatCents || 0, color: "#B4322A" },
    ];
    const totalCents = segments.reduce((sum, seg) => sum + Math.max(0, seg.cents), 0);
    const W = 600;
    const H = 18;
    let cursor = 0;
    const rects = [];
    if (totalCents > 0) {
      for (const seg of segments) {
        if (seg.cents <= 0) continue;
        const width = Math.max(4, (seg.cents / totalCents) * W);
        const clamped = Math.min(width, W - cursor);
        if (clamped > 0) {
          rects.push(s("rect", { x: cursor.toFixed(1), y: 0, width: clamped.toFixed(1), height: H, fill: seg.color, rx: cursor === 0 ? 3 : 0 }));
          cursor += clamped;
        }
      }
    }
    const barSvg = s("svg", { class: "cost-bar-svg", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": "Proportional landed cost stacked bar" },
      s("rect", { x: 0, y: 0, width: W, height: H, rx: 3, fill: "#E7DFCE" }),
      ...rects);
    const kpi = (label, value, sub, tone = "") => h("div", { class: `cost-kpi${tone ? ` ${tone}` : ""}` },
      h("span", { class: "cost-kpi-label" }, label),
      h("strong", { class: "cost-kpi-val mono" }, value),
      h("span", { class: "cost-kpi-sub" }, sub));
    const exporterText = state.freightQuote ? computed.totalPayable : "Needs quote";
    const exporterSub = state.freightQuote && currency !== "USD"
      ? FxRates.money(computed.totalPayableCents, currency)
      : state.freightQuote ? `${state.incoterm} payable` : "Attach HarborQuote";
    const ftaVal = fta.applies ? fta.dutySavings : "MFN";
    const ftaSub = fta.applies ? `${fta.agreement} ${fta.claimed ? "saved" : "available"}` : "No bilateral FTA";
    box.replaceChildren(
      h("div", { class: "cost-kpis" },
        kpi("Goods", computed.goodsValue, `${computed.lines.length} SKU${computed.lines.length === 1 ? "" : "s"}`),
        kpi("Freight & Ins.", state.freightQuote ? CustomsEngine.usd(freightCents) : "Pending", state.freightQuote ? DeskView.currentMode(state) : "Request HarborQuote", state.freightQuote ? "teal" : ""),
        kpi("Duty + VAT", CustomsEngine.usd(taxCents), currency === "USD" ? "USD settlement" : FxRates.money(taxCents, currency), "ochre"),
        kpi(`Exporter (${state.incoterm})`, exporterText, exporterSub, state.freightQuote ? "ink" : ""),
        kpi("FTA Cushion", ftaVal, ftaSub, fta.applies && fta.claimed ? "emerald" : ""),
      ),
      h("div", { class: "cost-bar-wrap" }, barSvg),
      h("div", { class: "cost-legend" },
        ...segments.map(seg => {
          const pct = totalCents > 0 ? Math.round((seg.cents / totalCents) * 100) : 0;
          return h("span", { class: "cost-leg-item" },
            h("i", { class: "cost-dot", style: `background:${seg.color}` }),
            `${seg.label} `,
            h("strong", { class: "mono" }, `${pct}%`));
        })));
  }

  /**
   * The exchange-rate source badge and the customs settlement in the destination currency.
   *
   * :param state: The export state.
   * :param computed: The result of CustomsEngine.compute().
   */
  static renderFx(state, computed) {
    const snapshot = FxRates.current;
    const fx = state.fx;
    const live = snapshot.source === "live";
    const badge = h("span", { class: `badge ${live ? "ok" : "warn"}`, title: live ? fx.note : snapshot.reason || "" }, FxRates.label(snapshot));
    if (fx.currency === "USD") {
      $("fx-line").replaceChildren(badge, h("span", {}, " US entries settle in USD; no conversion."));
      return;
    }
    const customsCents = computed.dutiesCents + computed.feesCents + computed.importVatCents;
    $("fx-line").replaceChildren(badge,
      h("span", { class: "mono" }, ` 1 USD = ${fx.rateFromUsd} ${fx.currency}`),
      h("span", {}, " · duty and import VAT settle at "),
      h("strong", { class: "mono" }, FxRates.money(customsCents, fx.currency)));
  }

  /**
   * The FOB / CIF / DDP comparison and the trade-agreement saving.
   *
   * :param state: The export state.
   */
  static renderDecision(state) {
    const desk = DeskView.desk;
    const locked = state.status === "sealed";
    const currency = FxRates.CURRENCY_BY_DESTINATION[state.destination];
    const box = $("decision-matrix");
    if (!state.freightQuote) {
      box.replaceChildren(h("p", { class: "empty" }, "Attach a HarborQuote freight quote to compare FOB, CIF and DDP side by side."));
    } else {
      const columns = CustomsEngine.incotermMatrix(desk.filing);
      const pick = term => {
        if (!locked && term !== state.incoterm) {
          DeskView.apply({ incoterm: term }, "cargo-error");
        }
      };
      const cell = (column, cents, text) => h("td", { class: `num mono pickable${column.active ? " on" : ""}`, onclick: () => pick(column.incoterm) },
        text, currency === "USD" ? null : h("span", { class: "row-sub mono" }, FxRates.money(cents, currency)));
      const row = (label, sub, key) => h("tr", {},
        h("th", { scope: "row" }, label, h("span", { class: "row-sub" }, sub)),
        ...columns.map(column => cell(column, column[`${key}Cents`], column[key])));
      const bars = h("div", { class: "incoterm-bars", role: "group", "aria-label": "Seller vs buyer cost split by Incoterm" },
        h("div", { class: "incoterm-bars-legend" },
          h("span", { class: "incoterm-leg" }, h("i", { class: "incoterm-swatch exp" }), "Exporter pays"),
          h("span", { class: "incoterm-leg" }, h("i", { class: "incoterm-swatch buy" }), "Buyer pays")),
        ...columns.map(column => {
          const totalCents = Math.max(1, column.exporterPaysCents + column.buyerPaysCents);
          const expPct = Math.round((column.exporterPaysCents / totalCents) * 100);
          const buyPct = 100 - expPct;
          return h("button", {
            type: "button",
            class: `incoterm-bar-row${column.active ? " on" : ""}`,
            "aria-pressed": column.active ? "true" : "false",
            disabled: locked,
            onclick: () => pick(column.incoterm),
          },
            h("span", { class: "incoterm-tag mono" }, column.incoterm),
            h("span", { class: "incoterm-track", "aria-hidden": "true" },
              h("span", { class: "incoterm-seg exp", style: `width:${expPct}%` }),
              h("span", { class: "incoterm-seg buy", style: `width:${buyPct}%` })),
            h("span", { class: "incoterm-nums mono" }, `${expPct}% · ${column.exporterPays} / ${column.buyerPays}`));
        }));
      box.replaceChildren(bars, h("table", { class: "ledger matrix" },
        h("caption", { class: "visually-hidden" }, "Exporter pays, buyer pays and total landed cost under FOB, CIF and DDP"),
        h("thead", {}, h("tr", {},
          h("th", { scope: "col" }, "Same cargo under"),
          ...columns.map(column => h("th", { scope: "col", class: `num${column.active ? " on" : ""}` },
            h("button", { type: "button", class: "matrix-pick", "aria-pressed": column.active ? "true" : "false", disabled: locked, onclick: () => pick(column.incoterm) }, column.incoterm))))),
        h("tbody", {},
          row("Exporter pays", "charges on your side", "exporterPays"),
          row("Buyer pays", "on top of the invoice", "buyerPays"),
          row("Total landed cost", "invoice + every charge", "landedCost"))));
    }
    const fta = CustomsEngine.ftaSavings(desk.filing);
    const note = $("fta-savings");
    note.classList.toggle("on", fta.applies);
    if (!fta.applies) {
      note.replaceChildren(fta.text);
      DeskView.renderStress(state);
      return;
    }
    const amount = h("strong", { class: "mono" }, fta.dutySavings);
    const localAmount = currency === "USD" ? "" : ` (${FxRates.money(fta.dutySavingsCents, currency)})`;
    note.replaceChildren(
      h("span", { class: "fta-label" }, fta.claimed ? "Certificate saving" : "Unclaimed saving"),
      `Claiming ${fta.agreement} (${fta.originDocumentShort}) ${fta.claimed ? "saves" : "would save"} `,
      amount, localAmount,
      ` in ${fta.dutyRegion} import duties vs MFN ${fta.mfnRates.join(" / ")}`,
      fta.vatSavingsCents > 0 ? `, plus ${fta.vatSavings} less import VAT on the lower duty.` : ".",
      fta.claimed ? "" : " Tick the preference box to claim it.");
    DeskView.renderStress(state);
  }

  /** Non-mutating FX & freight sensitivity readout beneath Schedule D. */
  static renderStress() {
    const out = $("stress-readout");
    if (!out) return;
    const s = CustomsEngine.stressTest(DeskView.desk.filing, DeskView.stress);
    const fxOut = $("stress-fx-out");
    const frOut = $("stress-freight-out");
    if (fxOut) fxOut.textContent = `${s.fxShockPct > 0 ? "+" : ""}${s.fxShockPct}%`;
    if (frOut) frOut.textContent = `+${s.freightShockPct}%`;
    const delta = cents => (cents === 0 ? "±$0.00" : `${cents > 0 ? "+" : ""}${CustomsEngine.usd(cents)}`);
    const metric = (label, value, sub) => h("div", { class: "stress-cell" },
      h("span", { class: "stress-label" }, label),
      h("strong", {}, value),
      h("span", { class: "stress-sub" }, sub));
    out.replaceChildren(
      metric(`Exporter (${s.incoterm})`, CustomsEngine.usd(s.shockedExporterCents), `${delta(s.deltaExporterCents)} vs baseline`),
      metric("Total landed cost", CustomsEngine.usd(s.shockedLandedCents), s.hasFreight ? `${delta(s.deltaLandedCents)} freight+CIF cascade` : "attach HarborQuote for freight shock"),
      metric(`Customs (${s.currency})`, s.shockedCustomsLocal, s.currency === "USD" ? "USD lane · 0 FX conversion" : `1 USD = ${s.shockedRate} ${s.currency}`),
      metric("FTA duty cushion", s.ftaAgreement ? CustomsEngine.usd(s.ftaCushionCents) : "MFN lane", s.ftaAgreement ? `${s.ftaAgreement} buffer vs MFN` : "no bilateral tariff preference"),
    );
  }

  static renderFreight(state) {
    const quote = state.freightQuote;
    const body = $("freight-body");
    if (!quote) {
      body.replaceChildren(h("p", { class: "empty" }, "No quote attached yet. A quote request sends HarborQuote only the six fields shown below."));
      return;
    }
    const row = (label, value) => [h("dt", {}, label), h("dd", { class: "mono" }, value)];
    const bridged = quote.provenance.status === "bridge-verified";
    let badge = bridged ? "bridge-verified" : "digest checked";
    if (!quote.fitsFiling) {
      badge = "stale";
    }
    body.replaceChildren(
      h("p", { class: "quote-id mono" }, quote.quoteId, h("span", { class: quote.fitsFiling && bridged ? "badge ok" : "badge warn" }, badge)),
      h("p", { class: `quote-provenance ${bridged ? "bridged" : "external"}` }, quote.provenance.label),
      h("dl", { class: "kv" },
        ...row("Lane", quote.lane),
        ...row("Equipment", quote.equipment),
        ...row("Carrier", quote.carrier),
        ...row("Origin", quote.originCharges),
        ...row("Main freight", quote.mainFreight),
        ...row("Destination", quote.destinationCharges),
        ...row("Transit", `${quote.transitDays} d + ${quote.congestionBufferDays} d buffer`),
        ...row("Valid until", quote.validUntil),
        ...row("Source", { page: "page button", wire: "Cross-Origin Wire" }[quote.source] || "assistant"),
      ),
      ...quote.problems.map(problem => h("p", { class: "form-error" }, problem)),
    );
  }

  static renderDocuments(state) {
    const locked = state.status === "sealed";
    const docs = DeskView.desk.documents();
    $("documents-count").textContent = `${docs.filter(doc => doc.onFile).length} of ${docs.length} on file`;
    $("document-list").replaceChildren(...docs.map(doc => h("li", {},
      h("label", { class: "check" },
        h("input", { type: "checkbox", checked: doc.onFile, disabled: locked, onchange: event => {
          // A refusal, such as during sealing, puts the box back.
          if (!DeskView.desk.attestDocument(doc.id, event.target.checked).ok) {
            DeskView.render();
          }
        } }),
        h("span", {}, doc.title, h("span", { class: "row-sub" }, doc.reasons[0] + (doc.reasons.length > 1 ? ` (+${doc.reasons.length - 1})` : "")))),
    )));
  }

  /**
   * The mode the lane is drawn for: the attached quote's, or the one picked for a request.
   *
   * :param state: The export state.
   * :return: "OCEAN", "LCL" or "AIR".
   */
  static currentMode(state) {
    if (state.freightQuote) {
      // Quote tokens spell an ocean full-container quote as FCL.
      return state.freightQuote.mode === "FCL" ? "OCEAN" : state.freightQuote.mode;
    }
    return $("freight-mode")?.value || "OCEAN";
  }

  static renderRoute(state) {
    const strip = $("route-strip");
    const mode = DeskView.currentMode(state);
    const lane = CustomsData.DESTINATIONS[state.destination];
    const air = mode === "AIR";
    const origin = air
      ? { code: CustomsData.EXPORTER.originAirport, name: AIRPORTS[CustomsData.EXPORTER.originAirport] }
      : { code: CustomsData.EXPORTER.originPort, name: "Cat Lai" };
    const destination = air ? { code: lane.airport, name: AIRPORTS[lane.airport] || lane.portName } : { code: lane.port, name: lane.portName };
    const quote = state.freightQuote;
    const plan = state.shipment.cubeEstimate;
    const parts = [];
    if (plan) {
      if (mode === "OCEAN") {
        parts.push(`${plan.count} × ${plan.equipmentLabel}`, `${Math.round(plan.volumeUsePct)}% cube`);
      } else if (mode === "LCL") {
        parts.push("consolidated", `${state.shipment.volumeM3} m³`);
      } else {
        parts.push(`${plan.airChargeableKg.toLocaleString("en-US")} kg chargeable`);
      }
    }
    parts.push(quote ? `${quote.transitDays} d transit` : "transit on quote");
    const stage = state.status === "sealed" ? "sealed" : quote ? "quoted" : "planned";
    const bridged = quote?.provenance.status === "bridge-verified";
    const stageText = { sealed: "Pre-cleared", quoted: bridged ? "Quoted by HarborQuote" : "Quote attached, digest checked", planned: "Planned" }[stage];
    const node = (end, place) => h("div", { class: `route-node ${end}` },
      s("svg", { class: "route-mark", viewBox: "0 0 24 24", "aria-hidden": "true" },
        s("circle", { cx: 12, cy: 12, r: 9 }),
        s("circle", { cx: 12, cy: 12, r: 3.6, class: "core" })),
      h("span", { class: "route-code mono" }, place.code),
      h("span", { class: "route-name" }, place.name));
    const craft = air
      ? s("svg", { class: "route-craft air", viewBox: "0 0 26 20", "aria-hidden": "true" },
        s("path", { d: "M1 9.2h8.4L13.6 2h2.3l-2.6 7.2h6.2l2.2-3h1.8l-1.2 3.8 1.2 3.8h-1.8l-2.2-3h-6.2l2.6 7.2h-2.3l-4.2-7.2H1z" }))
      : s("svg", { class: "route-craft", viewBox: "0 0 48 22", "aria-hidden": "true" },
        s("path", { class: "hull", d: "M1 13h46l-5.5 7.5H7.5z" }),
        s("rect", { x: 5, y: 5, width: 7, height: 8 }),
        s("rect", { x: 7.5, y: 1.5, width: 2.5, height: 3.5 }),
        ...[14, 20.5, 27, 33.5, 40].map(x => s("rect", { x, y: 8, width: 5.5, height: 5, class: "box" })),
        ...[20.5, 27, 33.5].map(x => s("rect", { x, y: 2.6, width: 5.5, height: 5, class: "box" })));
    strip.dataset.stage = stage;
    strip.dataset.mode = mode;
    strip.setAttribute("aria-label", `Lane ${origin.code} ${origin.name} to ${destination.code} ${destination.name}, ${MODE_NAMES[mode]}: ${parts.join(", ")}. ${stageText}.`);
    strip.replaceChildren(
      node("from", origin),
      h("div", { class: "route-line" },
        h("p", { class: "route-caption" },
          h("span", { class: "route-mode" }, MODE_NAMES[mode]),
          h("span", { class: "mono" }, parts.join(" · "))),
        h("div", { class: "route-track" }, craft,
          s("svg", { class: "route-arrow", viewBox: "0 0 8 10", "aria-hidden": "true" }, s("path", { d: "M0 0l8 5-8 5z" }))),
        h("p", { class: "route-stage" }, stageText)),
      node("to", destination),
    );
  }

  static renderFirewall(state) {
    const desk = DeskView.desk;
    const request = desk.freightRequest(DeskView.currentMode(state));
    const entries = request.ok ? Object.entries(request.args) : [];
    $("fw-public-count").textContent = `${entries.length} PUBLIC`;
    if (request.ok) {
      const bytes = new TextEncoder().encode(JSON.stringify(request.args)).length;
      $("fw-shared").replaceChildren(...entries.flatMap(([key, value]) => [h("dt", {}, key), h("dd", {}, String(value))]));
      $("fw-shared-foot").textContent = `${entries.length} fields · ${bytes} B JSON · ${state.freightQuote?.provenance.status === "bridge-verified" ? "Sent on your request" : "Sent only on request"}`;
    } else {
      $("fw-shared").replaceChildren();
      $("fw-shared-foot").textContent = request.reason;
    }
    const values = desk.vault.values;
    const quoted = Boolean(desk.filing.freightQuote);
    const margin = CustomsEngine.marginCheck(desk.filing, CustomsEngine.compute(desk.filing), values);
    // Freight only lowers the margin, so a draft below the floor without it stays below it.
    const below = desk.filing.lines.length > 0 && margin.status === "warn";
    const badge = below
      ? [h("span", { class: "fw-badge warn" }, "Below floor"), quoted ? null : h("span", { class: "fw-when" }, "even before freight")]
      : quoted
        ? h("span", { class: "fw-badge ok" }, "Margin healthy")
        : h("span", { class: "fw-badge" }, "After a freight quote");
    $("fw-verdict").textContent = below
      ? "The LLM gets only “warn” and HarborQuote only the fields above. Neither sees a cost or your tax ID."
      : "The LLM sees only “pass” or “warn”.";
    const item = (label, value, cls = "mono") => [h("dt", {}, label), h("dd", { class: cls }, value)];
    $("vault-rows").replaceChildren(
      ...item("Exporter tax ID", desk.vault.maskedTaxId()),
      ...item("Wholesale unit costs", `${Object.keys(values.unitCostCents).length} SKUs, $•••.••`),
      ...item("Minimum gross margin floor", `${(values.minMarginBp / 100).toFixed(1)}%`),
      ...item("Local margin check", badge, ""),
    );
  }

  static renderSealBand(state) {
    const band = $("seal-band");
    const sealed = DeskView.desk.sealed;
    if (!sealed) {
      band.hidden = true;
      band.replaceChildren();
      return;
    }
    const cert = sealed.certificate;
    const fresh = DeskView.stamped !== cert.filingId;
    DeskView.stamped = cert.filingId;
    const checks = DeskView.checks(cert.filingId);
    // The +$1 test from this band or the Seal card, while it is on this seal.
    const lab = DeskView.lab;
    const forged = lab?.source === "filing" && lab.change && lab.original.certificate.filingId === cert.filingId ? lab : null;
    const row = (label, value, cls = "mono") => [h("dt", {}, label), h("dd", { class: cls }, value)];
    band.hidden = false;
    band.replaceChildren(
      DeskView.stamp(sealed, fresh),
      h("div", { class: "seal-proof" },
        h("p", { class: "seal-proof-title" }, "Sealed in this browser with Web Crypto"),
        h("dl", { class: "kv proof" },
          ...row("Filing", cert.filingId),
          ...row("Signed", `${cert.signedAt.slice(0, 10)} ${cert.signedAt.slice(11, 19)} UTC`),
          ...row("Manifest", `SHA-256 ${cert.manifestDigest.slice(0, 24)}…`),
          ...row("Signature", `${cert.signature.slice(0, 24)}…`),
          ...(sealed.countersignature ? row("Approver", sealed.countersignature.decision === "approved" ? "Countersigned · approved" : "Countersigned · held for inspection") : []),
        ),
        h("div", { class: "row" },
          h("button", { type: "button", class: "button-ink small", id: "verify-seal", onclick: () => DeskView.verify("genuine") }, "Verify signature"),
          h("button", { type: "button", class: "button-outline small", id: "verify-tampered", onclick: () => DeskView.verify("tampered") }, "Try a tampered copy"),
          h("button", { type: "button", class: "button-crimson small", id: "seal-tamper", "aria-pressed": String(Boolean(forged)), onclick: () => DeskView.bandTamper(!forged) }, "Simulate Tamper (+1 USD)")),
        h("div", { class: "proofs", role: "status" },
          checks.genuine ? DeskView.proofBadge(checks.genuine) : h("p", { class: "fine" }, "Verify recomputes the manifest digest and runs crypto.subtle.verify with the certificate's public key."),
          checks.tampered ? DeskView.proofBadge(checks.tampered) : null,
          forged ? DeskView.forgedBadge(forged) : null),
        h("div", { class: "row" },
          h("button", { type: "button", class: "link-button", id: "open-tamper", onclick: () => DeskView.goToTamper() }, "Tamper test: raise the freight total by $1 →")),
        h("div", { class: "row seal-export" },
          h("span", { class: "seal-export-label" }, "Certificate"),
          h("button", { type: "button", class: "button-outline small", id: "download-seal", onclick: () => DeskView.downloadCertificate(sealed) }, "Download certificate (.json)"),
          h("button", { type: "button", class: "button-outline small", id: "print-seal", onclick: () => DeskView.printForm(sealed) }, "Print Form PD-1"),
          h("button", { type: "button", class: "button-outline small", id: "export-audit", onclick: () => DeskView.exportFilingAudit() }, "Export Audit (.md)")),
        DeskView.auditNote("audit-note-band", cert.filingId),
      ),
    );
    void state;
  }

  /**
   * The +$1 tamper test's verdict on the stamp.
   *
   * :param lab: The tamper lab, holding a forged copy's check.
   * :return: An element.
   */
  static forgedBadge({ check, change }) {
    return h("div", { class: `proof-badge ${check.intact ? "bad" : "tampered good"}` },
      s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-hidden": "true" }, s("path", { d: "M5 5l10 10M15 5L5 15" })),
      h("p", {},
        h("strong", {}, check.intact ? "Tampered copy was accepted" : "Tampered Payload Rejected"),
        h("span", {}, `Freight total ${change.before} → ${change.after} in a copy: SHA-256 differs in ${check.differing} of 64 hex characters. `),
        h("button", { type: "button", class: "link-button", id: "seal-tamper-restore", onclick: () => DeskView.bandTamper(false) }, "Restore Valid Seal")));
  }

  /**
   * Run the +$1 tamper test, or restore the seal, from the stamp on Form PD-1. Focus stays
   * on the toggle button there.
   *
   * :param tamper: True to tamper.
   */
  static async bandTamper(tamper) {
    if (DeskView.lab?.source !== "filing" || !DeskView.lab.check) {
      await DeskView.openFilingLab();
    }
    await DeskView.runTamper(tamper, false);
    $("seal-tamper")?.focus({ preventScroll: true });
  }

  /**
   * The line that says what the last audit export did.
   *
   * :param id: The element's id.
   * :param filingId: The sealed filing's ID.
   * :return: An element, empty until an export runs.
   */
  static auditNote(id, filingId) {
    const note = DeskView.audit?.filingId === filingId ? DeskView.audit : null;
    return h("p", { id, class: `audit-note ${note?.tone || ""}`, role: "status" }, note?.text);
  }

  /**
   * Export the sealed filing's clearance audit and say so beside both buttons.
   */
  static async exportFilingAudit() {
    const sealed = DeskView.desk.sealed;
    const filingId = sealed.certificate.filingId;
    const report = (tone, text) => {
      DeskView.audit = { filingId, tone, text };
      // Write into the lines that are there, so the pressed button keeps focus.
      for (const id of ["audit-note-band", "audit-note-card"]) {
        const line = $(id);
        if (line) {
          line.className = `audit-note ${tone}`;
          line.textContent = text;
        }
      }
    };
    await DeskView.exportAudit(() => CustomsSeal.exportBundle(sealed, DeskView.desk.subtle), report, DeskView.evidence());
  }

  /**
   * Write the clearance and privacy audit for a certificate and save it as Markdown.
   *
   * :param bundle: A function that gives the certificate bundle or its JSON text.
   * :param report: Called with a tone and a sentence about the outcome.
   * :param evidence: What the Cross-Origin Wire measured, for this browser's own filing.
   */
  static async exportAudit(bundle, report, evidence = null) {
    report("", "Writing the audit…");
    try {
      const result = await ClearanceAudit.build({ bundle: await bundle(), desk: DeskView.desk, publisher: await ClearanceAudit.sitePublisher(), evidence });
      if (!result.ok) {
        report("bad", result.reason);
        return;
      }
      DeskView.download(result.filename, result.markdown, "text/markdown;charset=utf-8");
      report("ok", `Saved ${result.filename} · 0 private fields inside.`);
    } catch (error) {
      report("bad", `No audit was written: ${error.message}`);
    }
  }

  /**
   * Save text as a file.
   */
  static download(name, text, type) {
    const link = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /**
   * The circular crimson-ink seal, drawn as SVG.
   *
   * :param sealed: {certificate, manifest}.
   * :param fresh: Whether to play the stamping motion.
   * :return: The SVG element.
   */
  static stamp(sealed, fresh) {
    const cert = sealed.certificate;
    const laneText = `${sealed.manifest.lane.origin}→${sealed.manifest.lane.destination}`;
    const date = new Date(cert.signedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).toUpperCase();
    const text = (props, value) => s("text", { "text-anchor": "middle", x: 100, ...props }, value);
    return s("svg", { class: `customs-stamp${fresh ? " fresh" : ""}`, viewBox: "0 0 200 200", role: "img", "aria-label": `Customs seal: pre-cleared, ECDSA P-256, ${laneText}, filing ${cert.filingId}` },
      s("defs", {},
        s("filter", { id: "stamp-ink", x: "-5%", y: "-5%", width: "110%", height: "110%" },
          s("feTurbulence", { type: "fractalNoise", baseFrequency: "0.85", numOctaves: "2", seed: "11", result: "noise" }),
          s("feDisplacementMap", { in: "SourceGraphic", in2: "noise", scale: "1.8", result: "rough" }),
          s("feColorMatrix", { in: "noise", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.3 1.6", result: "speckle" }),
          s("feComposite", { in: "rough", in2: "speckle", operator: "in" })),
        s("path", { id: "stamp-arc-top", d: "M 30 100 A 70 70 0 0 1 170 100" }),
        s("path", { id: "stamp-arc-bottom", d: "M 20 100 A 80 80 0 0 0 180 100" })),
      s("g", { filter: "url(#stamp-ink)" },
        s("circle", { cx: 100, cy: 100, r: 95, class: "st-ring heavy" }),
        s("circle", { cx: 100, cy: 100, r: 89, class: "st-ring" }),
        s("circle", { cx: 100, cy: 100, r: 61, class: "st-ring" }),
        s("text", { class: "st-arc" }, s("textPath", { href: "#stamp-arc-top", startOffset: "50%", "text-anchor": "middle" }, "PRE-CLEARED FOR EXPORT")),
        s("text", { class: "st-arc" }, s("textPath", { href: "#stamp-arc-bottom", startOffset: "50%", "text-anchor": "middle" }, "ECDSA P-256 · SHA-256")),
        s("path", { class: "st-fill", d: "M25 95.5l3.6 4.5-3.6 4.5-3.6-4.5z M175 95.5l3.6 4.5-3.6 4.5-3.6-4.5z" }),
        text({ y: 73, class: "st-small" }, "CAT LAI · VN"),
        text({ y: 93, class: "st-lane" }, laneText),
        s("path", { class: "st-ring", d: "M50 100h100" }),
        text({ y: 113, class: "st-id" }, cert.filingId),
        text({ y: 125, class: "st-meta" }, `${date} · ${cert.signedAt.slice(11, 16)} UTC`),
        text({ y: 136, class: "st-meta" }, `SHA-256 ${cert.manifestDigest.slice(0, 8).toUpperCase()}`)),
    );
  }

  /**
   * The checks run on a filing so far.
   *
   * :param filingId: The sealed filing's ID.
   * :return: {genuine?, tampered?}.
   */
  static checks(filingId) {
    return DeskView.verification && DeskView.verification.filingId === filingId ? DeskView.verification : {};
  }

  static proofBadge(check) {
    const good = check.kind === "genuine" ? check.valid : !check.valid;
    const title = check.kind === "genuine"
      ? (check.valid ? "Signature verified" : "Signature does not verify")
      : (check.valid ? "Tampered copy was accepted" : "Tampered copy rejected");
    const mark = check.valid
      ? s("path", { d: "M4 10.5l4 4 8-9" })
      : s("path", { d: "M5 5l10 10M15 5L5 15" });
    return h("div", { class: `proof-badge ${check.kind} ${good ? "good" : "bad"}` },
      s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-hidden": "true" }, mark),
      h("p", {}, h("strong", {}, title), h("span", {}, `${check.detail ? `${check.detail} ` : ""}${check.reason} Checked ${check.at}.`)));
  }

  /**
   * Re-verify the seal with crypto.subtle.verify, on the real manifest or on a forged copy
   * whose digest was recomputed, so only the signature can catch it.
   *
   * :param kind: "genuine" or "tampered".
   * :return: A promise of {valid, reason}.
   */
  static async verify(kind = "genuine") {
    const desk = DeskView.desk;
    const sealed = desk.sealed;
    if (!sealed) {
      return { valid: false, reason: "Nothing is sealed yet." };
    }
    let check;
    let detail = "";
    if (kind === "genuine") {
      check = await desk.verifySeal();
      detail = "Manifest re-hashed; digest matches.";
    } else {
      const forged = structuredClone(sealed.manifest);
      const original = forged.totals.totalPayableCents;
      forged.totals.totalPayableCents = Math.round(original * 0.8);
      forged.totals.totalPayable = CustomsEngine.usd(forged.totals.totalPayableCents);
      const forgedCert = { ...sealed.certificate, manifestDigest: Digest.sha256Hex(Digest.canonical(forged)) };
      check = await CustomsSeal.verify(forgedCert, forged, desk.subtle);
      detail = `Copy with exporter-pays cut from ${CustomsEngine.usd(original)} to ${forged.totals.totalPayable} and its digest recomputed.`;
    }
    const at = new Date().toISOString().slice(11, 19) + " UTC";
    DeskView.verification = { ...DeskView.checks(sealed.certificate.filingId), filingId: sealed.certificate.filingId, [kind]: { kind, valid: check.valid, reason: check.reason, detail, at } };
    DeskView.render();
    return check;
  }

  /**
   * Where the compliance review stands, with a jump to the approver's screen.
   */
  static renderReview() {
    const desk = DeskView.desk;
    const review = desk.complianceSummary();
    const box = $("review-status");
    const time = iso => (iso ? `${iso.slice(11, 16)} UTC` : "");
    const open = () => h("button", { type: "button", class: "link-button", id: "open-approver", onclick: () => DeskView.openApprover() }, "Open approver view →");
    let tone = "";
    let parts = [];
    if (desk.sealed?.countersignature?.decision === "approved") {
      tone = "ok";
      parts = [`Countersigned by the Compliance Approver · ${time(desk.sealed.countersignature.decidedAt)}`];
    } else if (review?.onHold) {
      tone = "bad";
      parts = [`Held for inspection: ${desk.review.holds.at(-1).reason}. `,
        desk.sealed ? "Only the approver can release it. " : review.status === "submitted" ? "Submitted again, waiting for the approver. " : "Address it, then submit for approval again. ",
        open()];
    } else if (review?.status === "submitted") {
      tone = review.changedSinceSubmission ? "warn" : "ok";
      parts = review.changedSinceSubmission
        ? ["The filing changed after you submitted it. Submit it again."]
        : [`Submitted for approval · v${desk.review.submission.version} · ${time(review.submittedAt)}. `, open()];
    } else if (desk.sealed) {
      parts = ["The Compliance Approver can countersign this seal. ", open()];
    }
    box.className = `review-status ${tone}`;
    box.replaceChildren(...parts);
    $("submit-approval").disabled = Boolean(review?.status === "submitted" && !review.changedSinceSubmission);
  }

  static onSubmitApproval() {
    const desk = DeskView.desk;
    const preview = desk.previewClearanceFiling({ ignoreHold: true });
    const result = desk.submitForApproval({
      expectedVersion: preview.version,
      expectedTotalPayableUsd: preview.totalPayableUsd || 0,
      declarantName: $("declarant").value,
      acknowledgeMarginWarning: $("ack-margin").checked,
    });
    $("seal-error").textContent = result.ok ? "" : result.reason;
    if (result.ok) {
      $("preview-box").hidden = true;
      $("open-approver")?.focus({ preventScroll: true });
    }
  }

  static renderSeal(state) {
    const sealed = DeskView.desk.sealed;
    DeskView.renderReview();
    $("seal-form").hidden = Boolean(sealed);
    const stamp = $("stamp-box");
    if (!sealed) {
      stamp.hidden = true;
      stamp.replaceChildren();
      return;
    }
    $("preview-box").hidden = true;
    const cert = sealed.certificate;
    const genuine = DeskView.checks(cert.filingId).genuine;
    stamp.hidden = false;
    stamp.replaceChildren(
      h("dl", { class: "kv cert" },
        h("dt", {}, "Declarant"), h("dd", {}, sealed.manifest.declarant),
        h("dt", {}, "Exporter pays"), h("dd", { class: "mono" }, sealed.manifest.totals.totalPayable),
        h("dt", {}, "Manifest SHA-256"), h("dd", { class: "mono hash" }, cert.manifestDigest),
        h("dt", {}, "Signature"), h("dd", { class: "mono hash" }, cert.signature),
        h("dt", {}, "Public key (x)"), h("dd", { class: "mono hash" }, cert.publicKey.x),
      ),
      h("div", { class: "row" },
        h("button", { type: "button", class: "button-outline small", onclick: () => DeskView.verify("genuine") }, "Verify signature"),
        h("button", { type: "button", class: "button-outline small", onclick: () => DeskView.downloadCertificate(sealed) }, "Download certificate (.json)"),
        h("button", { type: "button", class: "button-outline small", id: "export-audit-card", onclick: () => DeskView.exportFilingAudit() }, "Export Audit (.md)"),
        h("button", { type: "button", class: "button-outline small", onclick: () => DeskView.desk.startNewFiling() }, "Start a new filing")),
      DeskView.auditNote("audit-note-card", cert.filingId),
      h("p", { class: `verify-result${genuine ? (genuine.valid ? " ok" : " bad") : ""}`, role: "status" }, genuine ? genuine.reason : ""),
    );
    void state;
  }

  /**
   * Save the sealed filing as a self-contained .portdesk-seal.json bundle. The bundle
   * holds the signed public manifest and certificate only, never the confidential ledger.
   *
   * :param sealed: {certificate, manifest}.
   */
  static async downloadCertificate(sealed) {
    const bundle = await CustomsSeal.exportBundle(sealed, DeskView.desk.subtle);
    DeskView.download(`${sealed.certificate.filingId}.portdesk-seal.json`, `${JSON.stringify(bundle, null, 2)}\n`, "application/json");
  }

  /**
   * Print the sealed Form PD-1 on A4 (the print style sheet hides the controls). The
   * document title becomes the filing ID, so a saved PDF is named after it.
   *
   * :param sealed: {certificate, manifest}.
   */
  static printForm(sealed) {
    const title = document.title;
    document.title = `Form PD-1 ${sealed.certificate.filingId}`;
    window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
    window.print();
  }

  /**
   * Verify a .portdesk-seal.json file picked by the visitor, in this browser only.
   *
   * :param file: A File.
   * :return: A promise of the check.
   */
  static async verifyExternal(file) {
    const box = $("cert-check-result");
    box.replaceChildren(h("p", { class: "fine" }, `Checking ${file.name} …`));
    const text = file.size > 1024 * 1024 ? null : await file.text();
    const check = text === null
      ? { valid: false, code: "malformed", reason: `The file is ${Math.round(file.size / 1024)} KB; a certificate is a few KB.` }
      : await CustomsSeal.verifyBundle(text, DeskView.desk.subtle);
    box.replaceChildren(DeskView.externalBadge(check, file.name, text));
    // The tamper test follows the last certificate that verified: this file, or else
    // the filing's own seal.
    if (check.valid) {
      await DeskView.openLab({ source: "file", label: file.name, bundle: JSON.parse(text) });
    } else if (DeskView.lab?.source === "file") {
      DeskView.lab = null;
      DeskView.renderTamperLab();
      DeskView.labFiling = null;
      DeskView.syncTamperLab();
    }
    return check;
  }

  static syncByteDrill() {
    const drill = DeskView.byteDrill;
    const { sealed, filing, version } = DeskView.desk;
    if (drill && (drill.source !== (sealed || filing) || drill.version !== version)) {
      DeskView.byteDrill = null;
      $("byte-drill-button").disabled = false;
      $("byte-drill-result").hidden = true;
      $("byte-drill-result").replaceChildren();
      $("byte-drill-status").textContent = "";
    }
  }

  static async runByteDrill(restore = false) {
    DeskView.syncByteDrill();
    const desk = DeskView.desk;
    const button = $("byte-drill-button");
    if (button.disabled || (restore && !DeskView.byteDrill?.result)) {
      return;
    }
    const drill = restore ? DeskView.byteDrill : { source: desk.sealed || desk.filing, version: desk.version };
    const panel = $("byte-drill-result");
    const status = $("byte-drill-status");
    DeskView.byteDrill = drill;
    button.disabled = true;
    panel.hidden = true;
    panel.replaceChildren();
    status.textContent = "";
    try {
      if (restore) {
        drill.check = await SealTamper.checkByteCopy(drill.result.original, desk.subtle);
        if (!drill.check.commitmentMatches || !drill.check.signatureValid) {
          throw new Error("The original certificate failed verification.");
        }
      } else {
        drill.result = await SealTamper.runByteDrill(desk);
        drill.check = drill.result.changed;
      }
      DeskView.syncByteDrill();
      if (DeskView.byteDrill === drill) {
        DeskView.renderByteDrill(drill, restore);
      }
    } catch (error) {
      DeskView.syncByteDrill();
      if (DeskView.byteDrill === drill) {
        status.textContent = `Seal drill unavailable. ${error.message}`;
      }
    } finally {
      if (DeskView.byteDrill === drill) {
        button.disabled = false;
        if (panel.hidden) {
          button.focus({ preventScroll: true });
        }
      }
    }
  }

  static renderByteDrill(drill, restored) {
    const { result, check } = drill;
    const { change, clean, ephemeral, original } = result;
    const panel = $("byte-drill-result");
    const byteLabel = byte => `${String.fromCharCode(byte)} (0x${byte.toString(16).padStart(2, "0")})`;
    const verdict = restored
      ? "SEAL VERIFIED · ECDSA P-256 CUSTOMS SEAL INTACT"
      : "TAMPER DETECTED · ECDSA P-256 CUSTOMS SEAL INVALID";
    panel.classList.toggle("restored", restored);
    panel.replaceChildren(...[
      h("header", { class: "tamper-head" },
        h("h3", { id: "byte-drill-heading" }, "1-Byte Customs Seal Tamper Drill"),
        h("span", { class: "mono" }, ephemeral ? SealTamper.DRILL_NOTE : `${original.certificate.filingId} · in-tab copy`)),
      h("p", { class: "byte-verdict mono", tabindex: -1 }, verdict),
      restored ? null : h("dl", { class: "byte-diff mono" },
        h("dt", {}, "Signed field"), h("dd", {}, change.field),
        h("dt", {}, "UTF-8 byte offset"), h("dd", {}, `${change.offset} (zero-based)`),
        h("dt", {}, "Original byte"), h("dd", {}, h("del", {}, byteLabel(change.before))),
        h("dt", {}, "Tampered byte"), h("dd", {}, h("ins", {}, byteLabel(change.after)))),
      h("dl", { class: "byte-diff" },
        h("dt", {}, "SHA-256 commitment"), h("dd", {}, check.commitmentMatches ? "Matches" : "Mismatch"),
        h("dt", {}, "ECDSA P-256 signature"), h("dd", {}, check.signatureValid ? "Verified" : "Rejected")),
      h("dl", { class: "tamper-hashes mono" },
        h("dt", {}, "Committed"), h("dd", {}, DeskView.digest(check.committed, check.recomputed)),
        h("dt", {}, "Recomputed"), h("dd", {}, DeskView.digest(check.recomputed, check.committed))),
      !restored && clean.signatureValid && clean.commitmentMatches
        ? h("p", { class: "fine" }, "The original certificate passed both checks.") : null,
      h("p", { class: "byte-privacy" }, "0 private sly_data fields in either certificate JSON"),
      h("div", { class: "row" },
        h("button", {
          type: "button", class: "button-outline small", id: "byte-drill-download",
          onclick: () => {
            const blob = new Blob([JSON.stringify(original, null, 2)], { type: "application/json" });
            const link = h("a", { href: URL.createObjectURL(blob), download: `portdesk-seal-${original.certificate.filingId || "drill"}.json` });
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          },
        }, "Download Clean JSON"),
        restored ? null : h("button", { type: "button", class: "button-outline small", id: "byte-drill-restore", onclick: () => DeskView.runByteDrill(true) }, "Restore Verified Seal")),
    ].filter(Boolean));
    panel.hidden = false;
    panel.querySelector(".byte-verdict").focus();
  }

  /**
   * Keep the tamper test on the newest seal: open it when the filing is sealed, and drop
   * it when that filing is replaced. A loaded certificate stays until then.
   */
  static syncTamperLab() {
    const sealed = DeskView.desk.sealed;
    const filingId = sealed?.certificate.filingId || null;
    if (filingId === DeskView.labFiling) {
      return;
    }
    DeskView.labFiling = filingId;
    if (sealed) {
      DeskView.openFilingLab();
      return;
    }
    if (DeskView.lab?.source === "filing") {
      DeskView.lab = null;
    }
    DeskView.renderTamperLab();
  }

  /**
   * Put this filing's seal, exported as a certificate bundle, on the tamper test.
   *
   * :return: A promise that resolves once it is verified.
   */
  static openFilingLab() {
    const sealed = DeskView.desk.sealed;
    return DeskView.openLab({ source: "filing", label: `This filing · ${sealed.certificate.filingId}`, bundle: CustomsSeal.exportBundle(sealed, DeskView.desk.subtle) });
  }

  /**
   * Verify a bundle and show it on the tamper test.
   *
   * :param options: {source: "filing" or "file", label, bundle: the bundle or a promise of it}.
   */
  static async openLab({ source, label, bundle }) {
    const lab = { source, label, original: null, check: null, change: null };
    DeskView.lab = lab;
    DeskView.renderTamperLab();
    lab.original = await bundle;
    lab.check = await SealTamper.check(lab.original, DeskView.desk.subtle);
    if (DeskView.lab === lab) {
      DeskView.renderTamperLab();
    }
  }

  /**
   * Change the freight total by $1 in a copy, or go back to the certificate as issued,
   * and run the real verification again either way.
   *
   * :param tamper: True to tamper, false to restore.
   */
  static async runTamper(tamper, focus = true) {
    const lab = DeskView.lab;
    const forged = tamper ? SealTamper.tamper(lab.original) : null;
    const check = await SealTamper.check(forged ? forged.bundle : lab.original, DeskView.desk.subtle);
    if (DeskView.lab !== lab) {
      return;
    }
    lab.change = forged ? forged.change : null;
    lab.check = check;
    DeskView.renderTamperLab();
    DeskView.renderSealBand();
    $("tamper-announce").textContent = check.intact ? "Seal intact." : `Tampered payload rejected. ${check.reason}`;
    if (focus) {
      $(tamper ? "tamper-restore" : "tamper-simulate").focus({ preventScroll: true });
    }
  }

  /**
   * A digest in blocks of eight, with each character that differs from the other marked.
   */
  static digest(value, other) {
    return Array.from({ length: 8 }, (_, block) => h("span", { class: "hash-block" },
      ...[...value.slice(block * 8, block * 8 + 8)].map((char, index) => (char === other[block * 8 + index] ? char : h("mark", {}, char)))));
  }

  static renderTamperLab() {
    const box = $("tamper-lab");
    const lab = DeskView.lab;
    box.hidden = !lab?.check;
    if (box.hidden) {
      box.replaceChildren();
      return;
    }
    const { check, change } = lab;
    const freight = SealTamper.freightCents(lab.original.manifest);
    const mark = check.intact ? s("path", { d: "M4 10.5l4 4 8-9" }) : s("path", { d: "M5 5l10 10M15 5L5 15" });
    box.replaceChildren(
      h("p", { class: "tamper-head" }, h("strong", {}, "Tamper test"), h("span", { class: "mono" }, lab.label)),
      h("div", { class: `proof-badge ${check.intact ? "genuine good" : "bad"}` },
        s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-hidden": "true" }, mark),
        h("p", {},
          h("strong", {}, check.intact ? "Seal Intact" : "Tampered Payload Rejected"),
          h("span", {}, check.intact ? "The manifest hashes to the committed SHA-256, and the ECDSA P-256 signature verifies." : check.reason))),
      freight === null
        ? h("p", { class: "fine" }, "This certificate holds no freight quote to change.")
        : h("p", { class: "tamper-change" }, "Freight total ",
          change ? [h("del", { class: "mono" }, change.before), " → ", h("ins", { class: "mono" }, change.after), " in a copy, +$1.00"] : h("span", { class: "mono" }, CustomsEngine.usd(freight))),
      h("dl", { class: "tamper-hashes mono" },
        h("dt", {}, "committed"), h("dd", {}, DeskView.digest(check.committed, check.recomputed)),
        h("dt", {}, "recomputed"), h("dd", {}, DeskView.digest(check.recomputed, check.committed))),
      h("p", { class: `tamper-count${check.differing ? " bad" : ""}` }, check.differing ? `Hash mismatch: ${check.differing} of 64 hex characters differ.` : "Both SHA-256 digests match, character for character."),
      h("div", { class: "row" },
        h("button", { type: "button", class: "button-crimson small", id: "tamper-simulate", disabled: Boolean(change) || freight === null, onclick: () => DeskView.runTamper(true) }, "Simulate Tamper (+1 USD)"),
        h("button", { type: "button", class: "button-outline small", id: "tamper-restore", disabled: !change, onclick: () => DeskView.runTamper(false) }, "Restore Valid Seal")),
    );
    if (lab.source === "file" && DeskView.desk.sealed) {
      box.append(h("button", { type: "button", class: "link-button", onclick: () => DeskView.openFilingLab() }, "Test this filing's seal instead"));
    }
  }

  /**
   * Scroll from the stamp on Form PD-1 to this filing's tamper test.
   */
  static async goToTamper() {
    if (DeskView.lab?.source !== "filing") {
      await DeskView.openFilingLab();
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("tamper-lab").scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
    $("tamper-simulate").focus({ preventScroll: true });
  }

  /**
   * The verdict card for an uploaded certificate.
   *
   * :param check: The result of CustomsSeal.verifyBundle().
   * :param name: The file name.
   * :param text: The file's text, for the audit export of a certificate that verified.
   * :return: An element.
   */
  static externalBadge(check, name, text) {
    const causes = { malformed: "Not a certificate file", "missing-fields": "Missing fields", unsupported: "Unsupported algorithm", "digest-mismatch": "Digest tampered", "key-mismatch": "Public key swapped", "key-invalid": "Invalid public key", "signature-invalid": "Signature invalid", "countersignature-invalid": "Countersignature invalid" };
    const at = `${new Date().toISOString().slice(11, 19)} UTC`;
    const mark = check.valid ? s("path", { d: "M4 10.5l4 4 8-9" }) : s("path", { d: "M5 5l10 10M15 5L5 15" });
    const body = [h("strong", {}, check.valid ? "External certificate verified" : "External certificate rejected")];
    if (!check.valid) {
      body.push(h("span", { class: "ext-cause" }, causes[check.code] || "Rejected"));
    }
    body.push(h("span", {}, `${check.reason} Checked ${at}.`));
    if (check.valid) {
      const m = check.manifest;
      const row = (label, value) => [h("dt", {}, label), h("dd", { class: "mono" }, value)];
      body.push(h("dl", { class: "kv ext-facts" },
        ...row("Filing", check.filingId),
        ...row("Declarant", String(m.declarant ?? "—")),
        ...row("Lane", m.lane ? `${m.lane.origin} → ${m.lane.destination}` : "—"),
        ...row("Exporter pays", String(m.totals?.totalPayable ?? "—")),
        ...row("Incoterm", String(m.incoterm ?? "—")),
        ...(check.countersignature ? row("Approver", check.countersignature.decision === "approved" ? "Countersigned: approved" : `Countersigned: held. ${check.countersignature.reason}`) : [])));
      const note = h("span", { class: "audit-note", role: "status" });
      const report = (tone, message) => {
        note.className = `audit-note ${tone}`;
        note.textContent = message;
      };
      body.push(h("span", { class: "ext-actions" },
        h("button", { type: "button", class: "button-outline small", id: "export-audit-file", onclick: () => DeskView.exportAudit(() => text, report) }, "Export Audit (.md)")), note);
    }
    body.push(h("span", { class: "ext-file mono" }, name));
    return h("div", { class: `proof-badge external ${check.valid ? "genuine good" : "bad"}` },
      s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-hidden": "true" }, mark),
      h("p", {}, ...body));
  }

  /**
   * Run add_or_update_cargo from the page and show its refusal next to the control.
   *
   * :param args: The operation's arguments.
   * :param errorId: The id of the error line.
   * :return: The operation's result.
   */
  static apply(args, errorId) {
    const result = DeskView.desk.addOrUpdateCargo(args);
    $(errorId).textContent = result.ok ? "" : result.reason;
    if (!result.ok) {
      DeskView.render();
    }
    return result;
  }

  static onAddLine(event) {
    event.preventDefault();
    const sku = $("add-sku").value;
    const quantity = Number.parseInt($("add-qty").value, 10);
    const existing = DeskView.desk.filing.lines.find(line => line.sku === sku);
    const result = DeskView.apply({ lines: [{ sku, quantity: (existing ? existing.quantity : 0) + (quantity || 0) }] }, "cargo-error");
    if (result.ok) {
      $("add-qty").value = "100";
    }
  }

  static onPreview() {
    const preview = DeskView.desk.previewClearanceFiling();
    const box = $("preview-box");
    box.hidden = false;
    const items = [
      h("p", { class: preview.ready ? "preview-head ok" : "preview-head warn" }, preview.ready ? `Ready to seal · v${preview.version}` : "Not ready to seal"),
    ];
    if (preview.blockers) {
      items.push(h("ul", { class: "blockers" }, ...preview.blockers.map(text => h("li", {}, text))));
    }
    if (preview.totalPayable) {
      items.push(h("p", { class: "mono" }, `Exporter pays ${preview.totalPayable} under ${preview.incoterm}; import duties ${preview.importDuties}`));
    }
    if (preview.sly_data) {
      items.push(h("p", { class: "private-note" }, h("strong", {}, "Private to you: "), preview.sly_data.private_margin_check));
    }
    box.replaceChildren(...items);
  }

  static async onSeal(event) {
    event.preventDefault();
    const desk = DeskView.desk;
    const preview = desk.previewClearanceFiling();
    const args = {
      expectedVersion: preview.version,
      expectedTotalPayableUsd: preview.totalPayableUsd || 0,
      declarantName: $("declarant").value,
      acknowledgeMarginWarning: $("ack-margin").checked,
    };
    const check = desk.checkSeal(args);
    if (!check.ok) {
      $("seal-error").textContent = check.reason;
      return;
    }
    $("seal-error").textContent = "";
    // The page's own button gets the same dialog as the assistant's call.
    const { AssistantMount } = await import("./site.js");
    const content = AssistantMount.dialogContent({ action: "seal_customs_filing", origin: location.origin, effect: "irreversible", arguments: args });
    const confirmed = await new Promise(resolve => AssistantMount.openDialog(content, resolve));
    if (!confirmed) {
      return;
    }
    const result = await desk.sealCustomsFiling(args);
    $("seal-error").textContent = result.ok ? "" : result.reason;
  }

  static openVault() {
    const desk = DeskView.desk;
    const dialog = $("vault-dialog");
    const values = desk.vault.values;
    const error = h("p", { class: "form-error", role: "alert" });
    const taxId = h("input", { id: "vault-tax", value: values.taxId, autocomplete: "off", spellcheck: "false" });
    const floor = h("input", { id: "vault-floor", type: "number", min: "0", max: "80", step: "0.5", value: String(values.minMarginBp / 100) });
    const costInputs = CustomsData.SKUS.map(sku => h("input", { type: "number", min: "0", step: "0.01", value: (values.unitCostCents[sku.id] / 100).toFixed(2), "data-sku": sku.id, "aria-label": `Wholesale unit cost of ${sku.id}` }));
    const form = h("form", { method: "dialog", class: "vault-form" },
      h("h2", { id: "vault-heading" }, "Confidential ledger"),
      h("p", { class: "fine" }, "These values stay in this browser's storage. No website action returns them, the assistant never sees them, and HarborQuote never receives them. The filing check reports only pass or warn."),
      h("label", { for: "vault-tax" }, "Exporter tax ID (MST / EIN)"), taxId,
      h("label", { for: "vault-floor" }, "Minimum gross margin, %"), floor,
      h("table", { class: "ledger compact" },
        h("thead", {}, h("tr", {}, h("th", {}, "SKU"), h("th", { class: "num" }, "Sale price"), h("th", { class: "num" }, "Wholesale cost, USD"))),
        h("tbody", {}, ...CustomsData.SKUS.map((sku, index) => h("tr", {}, h("td", { class: "mono" }, sku.id), h("td", { class: "num mono" }, CustomsEngine.usd(sku.unitPriceCents)), h("td", { class: "num" }, costInputs[index]))))),
      error,
      h("div", { class: "row" },
        h("button", { type: "submit", class: "button-ink", value: "save" }, "Save privately"),
        h("button", { type: "button", class: "button-outline", onclick: () => dialog.close() }, "Close without saving")),
    );
    form.addEventListener("submit", submit => {
      const unitCosts = {};
      for (const input of costInputs) {
        unitCosts[input.dataset.sku] = input.value;
      }
      const result = desk.updateVault({ taxId: taxId.value, minMarginPct: floor.value, unitCosts });
      if (!result.ok) {
        submit.preventDefault();
        error.textContent = result.reason;
      }
    });
    dialog.replaceChildren(form);
    dialog.showModal();
  }
}
