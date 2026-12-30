// The Cross-Origin Wire panel. One button opens a consent card: the partner's origin, the
// fields that will cross and the private sly_data fields that stay. Approve runs the
// two-origin handshake (wire.js), and the panel shows the flow between the origins, each
// call's latency and status, the JSON that went over the bridge's MessagePort and the
// sly_data boundary audit. The handshake's quote attaches to the filing in one click.
// Decline stops before HarborQuote is contacted. A second consent card covers the 3-site
// check of HarborQuote through BeaconGrid (beacon.js). The two guard drills need no card:
// Test Leak Guard attaches this filing's private values to a real call and shows what
// sly-guard stripped before it was posted, and Test Injection Guard screens a simulated
// compromised partner's reply (injection-drill.js). DOM methods only.
import { App } from "./app.js";
import { BeaconVerify } from "./beacon.js";
import { CustomsEngine } from "./customs-engine.js";
import { DeskView, h, s } from "./desk-view.js";
import { HarborQuoteClient } from "./harborquote-client.js";
import { InjectionDrill } from "./injection-drill.js";
import { InjectionGuard } from "./injection-guard.js";
import { ClearanceJourney } from "./journey.js";
import { sameOriginAsset } from "./runtime/action-transport.js";
import { ConsentGate, CrossOriginWire, LeakProbe, WireAudit } from "./wire.js";

const $ = id => document.getElementById(id);

const STATUS = { ok: ["200 OK", "ok"], refused: ["Refused", "warn"], failed: ["Bridge error", "bad"], "not-shared": ["Not shared", "bad"] };

// The wire's buttons: their labels and what they say while working.
const BUTTONS = {
  "wire-run": ["2-Origin Handshake", "Calling HarborQuote…", "Calling HarborQuote across origins…"],
  "wire-beacon": ["3-Origin Verify (BeaconGrid)", "Verifying across 3 sites…", "Asking HarborQuote and BeaconGrid…"],
  "wire-guard": ["Leak Guard", "Testing guard…", "Testing sly-guard boundary…"],
  "wire-inject": ["Injection Guard", "Testing guard…", "Screening poisoned partner reply…"],
};

/**
 * The panel.
 */
export class WirePanel {
  static running = false;
  // The consent card waiting for the visitor's answer, from ConsentGate.card().
  static consent = null;
  // {peerOrigin, at} of a declined handshake, shown until the next run.
  static declined = null;
  // {report, audit, ledger, crossed, version, at} of the last handshake.
  static result = null;
  // {probe, unreachable, version, at} of the last leak guard test.
  static guard = null;
  // {card, harbor, publisher, beacon, assessment, audit, at} of the last 3-site check.
  static beacon = null;
  // {card, at} of a declined 3-site check.
  static beaconDeclined = null;
  // {drill, at} of the last injection guard test.
  static injection = null;
  // "handshake", "beacon", "guard" or "inject": whichever ran last is shown first.
  static latest = "handshake";
  // The pending consent lookup, or "unavailable" when the current attempt stopped early.
  static corridorPrompt = null;
  static selected = "quote_voyage";
  // Characters of JSON that fit across one message pane.
  static LINE = 76;

  /**
   * Wire the buttons and name the partner in the consent line.
   */
  static async mount() {
    $("wire-run").addEventListener("click", () => WirePanel.ask());
    $("wire-guard").addEventListener("click", () => WirePanel.testGuard());
    $("wire-beacon").addEventListener("click", () => WirePanel.askBeacon());
    $("wire-inject").addEventListener("click", () => WirePanel.testInjection());
    $("fw-test-leak").addEventListener("click", async () => {
      await WirePanel.testGuard();
      $("wire-guard").focus({ preventScroll: true });
    });
    $("fw-test-injection").addEventListener("click", () => {
      WirePanel.testInjection();
      $("wire-inject").focus({ preventScroll: true });
    });
    $("wire-toggle").addEventListener("click", () => WirePanel.toggle($("wire-body").hidden));
    WirePanel.mountCorridor();
    // The audit export reports what this panel measured.
    DeskView.evidence = () => WirePanel.evidence();
    WirePanel.render();
    App.page.subscribe(() => {
      WirePanel.markStale();
      WirePanel.syncQuote();
      WirePanel.syncConsent();
    });
    $("freight-mode").addEventListener("change", () => WirePanel.syncConsent());
    const name = async () => {
      $("wire-peer").textContent = new URL(await HarborQuoteClient.base()).host;
      WirePanel.renderCorridor();
    };
    // HarborQuoteClient saves a changed partner address in its own listener, which may
    // run after this one, so read it back on the next task.
    $("peer-base").addEventListener("change", () => setTimeout(() => {
      name().catch(() => {});
      WirePanel.syncConsent();
    }, 0));
    await name();
  }

  static mountCorridor() {
    const svg = $("wire-corridor-svg");
    const media = window.matchMedia("(max-width: 960px)");
    const keys = ["x", "y", "width", "height"];
    const segments = [...svg.querySelectorAll("[data-compact]")].map(node => ({
      node,
      wide: keys.map(key => node.getAttribute(key)),
      compact: node.getAttribute("data-compact").split(" "),
    }));
    const fit = () => {
      svg.setAttribute("data-layout", media.matches ? "compact" : "wide");
      for (const { node, compact, wide } of segments) {
        const values = media.matches ? compact : wide;
        keys.forEach((key, index) => node.setAttribute(key, values[index]));
      }
      WirePanel.renderCorridor();
    };
    media.addEventListener("change", fit);
    fit();
  }

  /**
   * Open or close the panel.
   *
   * :param open: True to show the body.
   */
  static toggle(open) {
    $("wire-body").hidden = !open;
    $("wire-toggle").textContent = open ? "Hide" : "Show";
    $("wire-toggle").setAttribute("aria-expanded", String(open));
  }

  /**
   * :param folder: HarborQuote's site folder; by default the one the page is set to.
   * :return: A promise of the address of HarborQuote's action bridge, from its manifest.
   */
  static async bridgeUrl(folder = null) {
    const base = folder || await HarborQuoteClient.base();
    const response = await fetch(`${base}/agent-manifest.json`, {
      credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      throw new Error(`The manifest at ${new URL(base).origin} answered ${response.status}.`);
    }
    const manifest = await response.json();
    return sameOriginAsset(base, manifest.actions.bridge);
  }

  static now() {
    return new Date().toISOString().slice(11, 19);
  }

  static showPanel() {
    $("wire").scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  /**
   * The consent card for the filing on screen. Reads this site's own files only.
   *
   * :return: A promise of ConsentGate.card()'s result.
   */
  static async card() {
    const desk = App.page;
    try {
      const peerBase = await HarborQuoteClient.base();
      return ConsentGate.card(desk, { peerBase, mode: DeskView.currentMode(desk.getExportState()) });
    } catch (error) {
      return { ok: false, reason: `HarborQuote's address could not be read. ${error.message}` };
    }
  }

  /**
   * Open the consent card. Nothing is sent until the visitor answers it.
   */
  static async ask() {
    if (WirePanel.running) {
      return;
    }
    WirePanel.toggle(true);
    WirePanel.latest = "handshake";
    WirePanel.declined = null;
    const request = WirePanel.corridorPrompt = WirePanel.card();
    WirePanel.renderCorridor();
    const card = await request;
    // Test Leak Guard may have started while the partner's address was read.
    if (WirePanel.corridorPrompt !== request) {
      return;
    }
    WirePanel.corridorPrompt = card.ok ? null : "unavailable";
    if (DeskView.role !== "exporter" || WirePanel.latest !== "handshake") {
      return;
    }
    if (!card.ok) {
      WirePanel.consent = null;
      WirePanel.result = null;
      WirePanel.render();
      WirePanel.status(`Nothing was sent: ${card.reason}`, "bad");
      return;
    }
    WirePanel.consent = card;
    WirePanel.render();
    WirePanel.showPanel();
    $("wire-consent-heading").focus({ preventScroll: true });
  }

  /**
   * :return: A promise of BeaconVerify.card()'s result.
   */
  static async beaconCard() {
    try {
      return BeaconVerify.card(App.page, { peerBase: await HarborQuoteClient.base(), pageOrigin: location.origin });
    } catch (error) {
      return { ok: false, reason: `HarborQuote's address could not be read. ${error.message}` };
    }
  }

  /**
   * Open the 3-site consent card. Nothing is sent until the visitor answers it.
   */
  static async askBeacon() {
    if (WirePanel.running) {
      return;
    }
    WirePanel.toggle(true);
    WirePanel.latest = "beacon";
    WirePanel.beaconDeclined = null;
    const request = WirePanel.corridorPrompt = WirePanel.beaconCard();
    WirePanel.renderCorridor();
    const card = await request;
    if (WirePanel.corridorPrompt !== request) {
      return;
    }
    WirePanel.corridorPrompt = card.ok ? null : "unavailable";
    if (DeskView.role !== "exporter" || WirePanel.latest !== "beacon") {
      return;
    }
    if (!card.ok) {
      WirePanel.consent = null;
      WirePanel.render();
      WirePanel.status(`Nothing was sent: ${card.reason}`, "bad");
      return;
    }
    WirePanel.consent = card;
    WirePanel.render();
    WirePanel.showPanel();
    $("wire-consent-heading").focus({ preventScroll: true });
  }

  /**
   * Keep an open card showing what would be sent now: the filing, the mode and the partner
   * address can change while it waits.
   */
  static async syncConsent() {
    const original = WirePanel.consent;
    if (!original) {
      return;
    }
    const card = await (original.kind === "beacon" ? WirePanel.beaconCard() : WirePanel.card());
    // The visitor may have answered while the partner's address was read.
    if (WirePanel.consent !== original) {
      return;
    }
    const focused = document.activeElement?.id;
    WirePanel.consent = card.ok ? card : null;
    if (!card.ok && !WirePanel.corridorPrompt && WirePanel.latest === (original.kind === "beacon" ? "beacon" : "handshake")) {
      WirePanel.corridorPrompt = "unavailable";
    }
    WirePanel.render();
    if (!card.ok) {
      WirePanel.status(`Nothing was sent: ${card.reason}`, "bad");
    } else if (focused?.startsWith("wire-")) {
      $(focused)?.focus({ preventScroll: true });
    }
  }

  /**
   * Stop here: nothing has been looked up or opened, so nothing is sent.
   */
  static async decline() {
    const card = WirePanel.consent;
    if (!card) {
      return;
    }
    WirePanel.consent = null;
    WirePanel.corridorPrompt = null;
    WirePanel.latest = card.kind === "beacon" ? "beacon" : "handshake";
    if (card.kind === "beacon") {
      await BeaconVerify.answer(card, "decline");
      WirePanel.beaconDeclined = { card, at: WirePanel.now() };
      WirePanel.render();
      $("wire-beacon").focus({ preventScroll: true });
      return;
    }
    const { peerOrigin } = await ConsentGate.answer(card, "decline");
    WirePanel.declined = { peerOrigin, at: WirePanel.now() };
    WirePanel.render();
    $("wire-run").focus({ preventScroll: true });
  }

  /**
   * Run the handshake the visitor approved and show what happened.
   */
  static async approve() {
    const card = WirePanel.consent;
    if (!card || WirePanel.running || DeskView.role !== "exporter") {
      return;
    }
    const current = await (card.kind === "beacon" ? WirePanel.beaconCard() : WirePanel.card());
    if (WirePanel.consent !== card) {
      return;
    }
    if (!current.ok || current.peerBase !== card.peerBase || JSON.stringify(current.calls) !== JSON.stringify(card.calls)) {
      WirePanel.consent = current.ok ? current : null;
      if (!current.ok && WirePanel.latest === (card.kind === "beacon" ? "beacon" : "handshake")) {
        WirePanel.corridorPrompt = "unavailable";
      }
      WirePanel.render();
      WirePanel.status("The consent details changed. Review the updated details before approving.", "warn");
      return;
    }
    if (card.kind === "beacon") {
      await WirePanel.approveBeacon(card);
      return;
    }
    const desk = App.page;
    // Consent covers what the card showed, so a changed filing asks again.
    if (card.version !== desk.version) {
      await WirePanel.syncConsent();
      if (WirePanel.consent) {
        WirePanel.status("The filing changed, so nothing was sent. Check the card again, then answer.", "warn");
      }
      return;
    }
    WirePanel.consent = null;
    WirePanel.corridorPrompt = null;
    WirePanel.latest = "handshake";
    // The answered card stays up until the replies replace it.
    $("wire-decline").disabled = true;
    $("wire-approve").disabled = true;
    $("wire-approve").textContent = "Approved · calling HarborQuote…";
    WirePanel.busy(true, "wire-run");
    // The private values and the version the calls were built from.
    const ledger = WireAudit.ledger(desk);
    const version = desk.version;
    try {
      const { report } = await ConsentGate.answer(card, "approve", { resolveBridge: WirePanel.bridgeUrl });
      const sent = report.frames.filter(frame => frame.direction === "sent").map(frame => frame.data);
      WirePanel.result = { report, card, ledger, audit: WireAudit.scan(sent, ledger), crossed: WireAudit.crossed(sent), version, at: WirePanel.now() };
      WirePanel.selected = report.exchanges[0]?.name || WirePanel.selected;
      WirePanel.render();
    } catch (error) {
      WirePanel.result = null;
      WirePanel.corridorPrompt = "unavailable";
      WirePanel.render();
      WirePanel.status(`Could not reach HarborQuote: ${error.message}`, "bad");
    } finally {
      WirePanel.busy(false);
    }
    WirePanel.showPanel();
    $("wire-run").focus({ preventScroll: true });
  }

  /**
   * Run the 3-site check the visitor approved and show what each site said.
   *
   * :param card: The approved card. Nothing in it comes from the filing but masked values.
   */
  static async approveBeacon(card) {
    const desk = App.page;
    WirePanel.consent = null;
    WirePanel.corridorPrompt = null;
    WirePanel.latest = "beacon";
    $("wire-decline").disabled = true;
    $("wire-approve").disabled = true;
    $("wire-approve").textContent = "Approved · verifying…";
    WirePanel.busy(true, "wire-beacon");
    const ledger = WireAudit.ledger(desk);
    try {
      const outcome = await BeaconVerify.answer(card, "approve", { resolveBridge: WirePanel.bridgeUrl });
      const sent = [...outcome.harbor.frames, ...outcome.beacon.frames].filter(frame => frame.direction === "sent").map(frame => frame.data);
      const audit = WireAudit.scan(sent, ledger);
      const assessment = BeaconVerify.assess({ card, ...outcome });
      WirePanel.beacon = { card, ...outcome, assessment: { ...assessment, verified: assessment.verified && !audit.leaks.length }, audit, sent, at: WirePanel.now() };
      WirePanel.render();
    } catch (error) {
      WirePanel.beacon = null;
      WirePanel.corridorPrompt = "unavailable";
      WirePanel.render();
      WirePanel.status(`The 3-site check stopped: ${error.message}`, "bad");
    } finally {
      WirePanel.busy(false);
    }
    WirePanel.showPanel();
    $("wire-beacon").focus({ preventScroll: true });
  }

  /**
   * Screen a simulated compromised partner's reply. Local: nothing is sent.
   */
  static testInjection() {
    if (WirePanel.running) {
      return;
    }
    WirePanel.toggle(true);
    WirePanel.latest = "inject";
    WirePanel.corridorPrompt = null;
    WirePanel.injection = { drill: InjectionDrill.run(App.page), at: WirePanel.now() };
    WirePanel.render();
    WirePanel.showPanel();
  }

  /**
   * Attach the private values to a quote_voyage call and show what the guard strips.
   * Respects visitor consent: if HarborQuote has not been approved in this session (or
   * was declined), runs the guard locally without contacting HarborQuote (0 bytes sent)
   * and preserves any open consent card or decline notice. Once approved, also sends the
   * clean allowlisted call live to verify HarborQuote's response.
   */
  static async testGuard() {
    if (WirePanel.running) {
      return;
    }
    const desk = App.page;
    const mode = DeskView.currentMode(desk.getExportState());
    WirePanel.toggle(true);
    WirePanel.latest = "guard";
    WirePanel.corridorPrompt = null;
    WirePanel.busy(true, "wire-guard");
    const version = desk.version;
    try {
      // Without visitor approval (or without HarborQuote), prove the strip locally with 0 bytes sent.
      const prior = WirePanel.result?.card;
      const current = prior && !WirePanel.declined && !WirePanel.consent ? await WirePanel.card() : null;
      const consented = current?.ok && DeskView.role === "exporter" && current.version === desk.version
        && current.peerBase === prior.peerBase && JSON.stringify(current.calls) === JSON.stringify(prior.calls);
      let unreachable = null;
      const bridgeUrl = consented
        ? await WirePanel.bridgeUrl(prior.peerBase).catch(error => {
            unreachable = `Could not reach HarborQuote: ${error.message}`;
            return null;
          })
        : null;
      if (!consented) {
        unreachable = "0 bytes sent to HarborQuote (local guard check — approve the live handshake first to also send the clean allowlisted call).";
      }
      const probe = await LeakProbe.run({ desk, bridgeUrl, mode });
      WirePanel.guard = probe.ok ? { probe, unreachable, version, at: WirePanel.now() } : null;
      WirePanel.render();
      if (!probe.ok) {
        WirePanel.corridorPrompt = "unavailable";
        WirePanel.status(`Nothing was sent: ${probe.reason}`, "bad");
      }
    } catch (error) {
      WirePanel.guard = null;
      WirePanel.corridorPrompt = "unavailable";
      WirePanel.render();
      WirePanel.status(`The leak guard test stopped: ${error.message}`, "bad");
    } finally {
      WirePanel.busy(false);
    }
    WirePanel.showPanel();
  }

  static busy(on, active = null) {
    WirePanel.running = on;
    for (const [id, [label, working, status]] of Object.entries(BUTTONS)) {
      $(id).disabled = on;
      $(id).textContent = on && id === active ? working : label;
      if (on && id === active) {
        WirePanel.status(status, "");
      }
    }
    $("fw-test-leak").disabled = on;
    $("fw-test-injection").disabled = on;
    WirePanel.renderCorridor();
  }

  static status(text, tone) {
    const line = $("wire-status");
    line.textContent = text;
    line.className = `wire-status ${tone}`;
  }

  /**
   * Say so when the filing changes after a run: the panel shows what was sent then.
   */
  static markStale() {
    const stale = $("wire-stale");
    const shown = [WirePanel.result, WirePanel.guard].filter(Boolean);
    if (stale && shown.length) {
      stale.hidden = shown.every(run => run.version === App.page.version);
    }
  }

  /**
   * The overall verdict of a run.
   *
   * :return: [text, tone].
   */
  static verdict(report) {
    if (report.ok) {
      return ["200 OK · Verified Origin", "ok"];
    }
    if (report.error) {
      return ["Bridge unavailable", "bad"];
    }
    if (!report.verified) {
      return ["Origin not verified", "bad"];
    }
    return STATUS[report.exchanges.find(exchange => exchange.status !== "ok").status];
  }

  /**
   * Whether a leak guard test let anything private through.
   */
  static leaked(probe) {
    return !probe.safe || probe.audit.leaks.length > 0 || probe.audit.privateBytes > 0;
  }

  /**
   * What crossed the wire in a leak guard test.
   *
   * :return: [text, tone].
   */
  static guardVerdict({ probe }) {
    if (WirePanel.leaked(probe)) {
      return ["Leak detected", "bad"];
    }
    if (!probe.posted) {
      return ["Nothing posted", "warn"];
    }
    const [label, tone] = STATUS[probe.report.exchanges[0].status];
    return [`${label} · allowlist only`, tone];
  }

  static corridorProof() {
    const { latest, running, consent, corridorPrompt, result, declined, beacon, beaconDeclined, guard, injection } = WirePanel;
    if (corridorPrompt === "unavailable") {
      return ["failed", "Check unavailable"];
    }
    if (corridorPrompt) {
      return ["preparing", "Preparing consent…"];
    }
    if (running) {
      return ["working", { handshake: "Calling HarborQuote…", beacon: "Checking both sites…", guard: "Testing firewall…" }[latest]];
    }
    if (consent && latest === (consent.kind === "beacon" ? "beacon" : "handshake")) {
      return ["consent", "Awaiting consent"];
    }
    if ((latest === "handshake" && declined) || (latest === "beacon" && beaconDeclined)) {
      return ["declined", "Declined · 0 sent"];
    }
    if (latest === "handshake" && result) {
      return result.report.ok && !result.audit.leaks.length && result.audit.privateBytes === 0
        ? ["verified", "Handshake verified"] : ["failed", "Handshake incomplete"];
    }
    if (latest === "beacon" && beacon) {
      return beacon.assessment.verified && beacon.audit.privateBytes === 0
        ? ["verified", beacon.card.localPeer ? "Published peer verified" : "3-site check verified"] : ["failed", "3-site check incomplete"];
    }
    if (latest === "guard" && guard) {
      return WirePanel.leaked(guard.probe)
        ? ["failed", "Leak detected"] : ["blocked", `${guard.probe.privateFields.length} private blocked`];
    }
    if (latest === "inject" && injection) {
      const { drill } = injection;
      return drill.blocked ? ["blocked", `${drill.mutated.length} fields mutated`] : ["failed", "Injection check failed"];
    }
    return ["idle", ""];
  }

  static renderCorridor() {
    const svg = $("wire-corridor-svg");
    const [state, proof] = WirePanel.corridorProof();
    const { latest, consent, beacon, beaconDeclined, result, guard, injection } = WirePanel;
    const origin = location.host || "Local origin";
    const peer = $("wire-peer").textContent;
    const beaconCard = consent?.kind === "beacon" ? consent : (beaconDeclined?.card || beacon?.card);
    const published = latest === "beacon" && beaconCard?.localPeer
      ? ` BeaconGrid checks the published HarborQuote at ${new URL(beaconCard.peerOrigin).host}.` : "";
    svg.setAttribute("data-operation", latest);
    svg.setAttribute("data-state", state);
    const receipt = $("wire-corridor-receipt");
    receipt.setAttribute("x", svg.getAttribute("data-layout") === "compact" ? "0" : latest === "beacon" ? "60%" : "20%");
    $("wire-corridor-origin").textContent = origin;
    $("wire-corridor-peer").textContent = peer;
    $("wire-corridor-peer").setAttribute("title", peer);
    $("wire-corridor-result").textContent = proof;
    $("wire-corridor-desc").textContent = `PortDesk, declarant at ${origin}, sends six cargo fields and zero sly_data fields to HarborQuote, freight peer at ${peer}, for a freight quote. PortDesk checks HarborQuote’s ECDSA P-256 attestation and looks up its listing through BeaconGrid’s bridge.${published}${proof ? ` ${proof}.` : ""}`;
    const audits = [result?.audit, beacon?.audit, guard?.probe.audit];
    const leaked = audits.some(audit => audit && (audit.leaks.length || audit.privateBytes)) || injection?.drill.privateBytes > 0;
    const vault = $("fw-leak-count");
    vault.textContent = leaked ? "LEAK DETECTED" : "0 LEAKED";
    vault.setAttribute("data-leak", String(leaked));
  }

  static render() {
    // The approver's screen keeps the panel empty; it redraws when the declarant returns.
    if (DeskView.role === "approver") {
      return;
    }
    WirePanel.renderCorridor();
    const body = $("wire-body");
    const { result, guard, consent, declined, beacon, beaconDeclined, injection, latest } = WirePanel;
    // An open card stands alone, apart from a guard drill run while it waits.
    if (consent) {
      WirePanel.status("Waiting for your answer · nothing has been sent", "warn");
      const drill = latest === "inject" && injection ? WirePanel.injected(injection) : latest === "guard" && guard ? WirePanel.leak(guard) : null;
      body.replaceChildren(consent.kind === "beacon" ? WirePanel.beaconConsentCard(consent) : WirePanel.consentCard(consent), ...(drill ? [drill] : []));
      return;
    }
    const has = { handshake: Boolean(result), guard: Boolean(guard), inject: Boolean(injection), beacon: Boolean(beaconDeclined || beacon) };
    const newest = has[latest] ? latest : ["handshake", "beacon", "guard", "inject"].find(kind => has[kind]) || null;
    const declinedStatus = () => [`Handshake declined at ${declined.at} UTC · nothing sent`, "warn"];
    const earlier = () => (declined ? [WirePanel.declinedBanner(declined), h("p", { class: "wire-earlier" }, "Below: what an earlier run on this page sent, before you declined.")] : []);
    if (!newest) {
      WirePanel.status(...(declined ? declinedStatus() : ["", ""]));
      body.replaceChildren(declined
        ? WirePanel.declinedBanner(declined)
        : h("p", { class: "wire-empty" }, "Run the handshake or the BeaconGrid check: a consent card comes first, then live calls, the exact messages and the privacy audit. Or run a guard drill to watch private values get stripped and a poisoned partner reply get blocked."));
      return;
    }
    WirePanel.status(...{
      handshake: () => (declined ? declinedStatus() : [WirePanel.summary(), WirePanel.verdict(result.report)[1]]),
      guard: () => {
        if (declined) {
          return declinedStatus();
        }
        const { probe } = guard;
        const outcome = WirePanel.leaked(probe) ? "LEAK DETECTED" : `${probe.privateFields.length} private fields stripped`;
        const problem = guard.unreachable || probe.report.error;
        return [`Test Leak Guard · ${outcome} · ${problem || (probe.posted ? "clean quote_voyage posted to HarborQuote" : "nothing posted")} · captured ${guard.at} UTC`, WirePanel.guardVerdict(guard)[1]];
      },
      inject: () => [`Test Injection Guard · ${InjectionDrill.verdict(injection.drill)} · simulated partner, nothing sent · ${injection.at} UTC`, injection.drill.blocked ? "ok" : "bad"],
      beacon: () => WirePanel.beaconStatus(),
    }[newest]());
    const banner = WirePanel.quoteBanner();
    const sections = {
      handshake: result
        ? [...(banner ? [banner] : []), ...(result.report.exchanges.length ? [WirePanel.calls(result.report), WirePanel.exchange(result.report)] : []), WirePanel.audit(result)]
        : [],
      guard: guard ? [WirePanel.leak(guard)] : [],
      inject: injection ? [WirePanel.injected(injection)] : [],
      beacon: [
        ...(beaconDeclined ? [WirePanel.beaconDeclinedBanner(beaconDeclined)] : []),
        ...(beaconDeclined && beacon ? [h("p", { class: "wire-earlier" }, "Below: what an earlier check on this page sent, before you declined.")] : []),
        ...(beacon ? [WirePanel.trust(beacon)] : []),
      ],
    };
    // The two-origin diagram heads a handshake or leak test. A test that never reached
    // HarborQuote has no second origin to draw.
    const report = newest === "guard" ? guard.probe.report : newest === "handshake" ? result.report : null;
    const flow = report?.peerOrigin ? [WirePanel.flow(report, ...(newest === "guard" ? WirePanel.guardVerdict(guard) : WirePanel.verdict(report)))] : [];
    const order = [newest, ...["handshake", "beacon", "guard", "inject"].filter(kind => kind !== newest)];
    const wireFirst = newest === "handshake" || newest === "guard";
    body.replaceChildren(
      ...(wireFirst ? earlier() : []),
      ...flow,
      h("p", { class: "wire-stale", id: "wire-stale", hidden: true }, "The filing changed after this run. These are the messages sent then."),
      ...order.flatMap(kind => (kind === "handshake" && !wireFirst ? [...earlier(), ...sections[kind]] : sections[kind])),
    );
    WirePanel.markStale();
  }

  /**
   * The consent card: who will be called, what crosses, what stays and the two answers.
   *
   * :param card: From ConsentGate.card().
   */
  static consentCard(card) {
    const shipment = card.fields.filter(field => field.shipment);
    const extra = card.fields.filter(field => !field.shipment);
    const shown = value => (Array.isArray(value) ? value.join(", ") : String(value));
    const column = (cls, title, sub, rows) => h("div", { class: `wire-col ${cls}` },
      h("p", { class: "wire-col-title" }, h("strong", {}, title), h("span", {}, sub)),
      h("table", { "aria-label": title }, h("tbody", {}, ...rows)));
    const sent = field => h("tr", { class: field.shipment ? "" : "extra" },
      h("th", { scope: "row", class: "mono" }, field.name),
      h("td", { class: "mono" }, shown(field.value), field.only ? h("span", { class: "consent-only" }, ` · ${field.only.join(", ")} only`) : null));
    return h("section", { class: "consent-card", id: "wire-consent-card", "aria-labelledby": "wire-consent-heading" },
      h("p", { class: "form-no" }, "Visitor consent card · partner site"),
      h("h3", { id: "wire-consent-heading", tabindex: "-1" }, `Call ${HarborQuoteClient.LABEL}?`),
      h("p", { class: "consent-target" }, "Target origin ", h("code", { id: "wire-consent-origin" }, card.peerOrigin)),
      h("p", { class: "consent-lead" }, `PortDesk will run ${card.calls.map(call => call.name).join(" and ")} through HarborQuote's action bridge, with no model and no API key. Nothing is sent until you approve.`),
      h("div", { class: "consent-diff" },
        column("crossed", `Will cross · ${shipment.length} public shipment fields`, extra.length ? `plus ${extra.length} booking fact${extra.length === 1 ? "" : "s"}` : "", [...shipment, ...extra].map(sent)),
        column("locked", `Stays here · ${card.kept.length} private sly_data fields`, "never sent", card.kept.map(secret => h("tr", {},
          h("th", { scope: "row", class: "mono" }, secret.key),
          h("td", { class: "mono" }, secret.masked))))),
      h("div", { class: "row consent-actions" },
        h("button", { type: "button", class: "button-ink", id: "wire-approve", onclick: () => WirePanel.approve() }, "Approve & Call HarborQuote"),
        h("button", { type: "button", class: "button-outline", id: "wire-decline", onclick: () => WirePanel.decline() }, "Decline — Send 0 Bytes")));
  }

  /**
   * The 3-site consent card: both addresses, the two public reads, what else is read and
   * what stays.
   *
   * :param card: From BeaconVerify.card().
   */
  static beaconConsentCard(card) {
    const column = (cls, title, sub, rows) => h("div", { class: `wire-col ${cls}` },
      h("p", { class: "wire-col-title" }, h("strong", {}, title), h("span", {}, sub)),
      h("table", { "aria-label": title }, h("tbody", {}, ...rows)));
    const row = (name, value) => h("tr", {}, h("th", { scope: "row", class: "mono" }, name), h("td", { class: "mono" }, value));
    return h("section", { class: "consent-card", id: "wire-consent-card", "aria-labelledby": "wire-consent-heading" },
      h("p", { class: "form-no" }, "Visitor consent card · a partner site and a directory"),
      h("h3", { id: "wire-consent-heading", tabindex: "-1" }, "Verify HarborQuote through BeaconGrid?"),
      h("p", { class: "consent-target" }, "BeaconGrid ", h("code", { id: "wire-consent-origin" }, card.beaconBase), " HarborQuote ", h("code", { id: "wire-consent-peer" }, card.peerOrigin)),
      h("p", { class: "consent-lead" }, `PortDesk will ask ${BeaconVerify.LABEL} two public, read-only questions, open HarborQuote's bridge to list what it shares, and check HarborQuote's publisher attestation. Nothing is sent until you approve.${card.sharesOrigin ? " BeaconGrid is published on this page's web origin, so its bridge runs sandboxed, with no access to this page or its storage." : ""}${card.localPeer ? ` This copy asks ${new URL(card.localPeer).host} for quotes, which no public directory can list, so this check covers the published HarborQuote.` : ""}`),
      h("div", { class: "consent-diff" },
        column("crossed", "Will be asked · public, read-only", "0 private sly_data bytes", [
          ...card.calls.map(call => row(call.name, WirePanel.flat(call.args))),
          row("HarborQuote catalog", "no arguments"),
          row("attestation.json + files", "public GET requests"),
        ]),
        column("locked", `Stays here · ${card.kept.length} private sly_data fields`, "never sent", card.kept.map(secret => row(secret.key, secret.masked)))),
      h("div", { class: "row consent-actions" },
        h("button", { type: "button", class: "button-ink", id: "wire-approve", onclick: () => WirePanel.approve() }, "Approve & Verify 3 Sites"),
        h("button", { type: "button", class: "button-outline", id: "wire-decline", onclick: () => WirePanel.decline() }, "Decline — Send 0 Bytes")));
  }

  static beaconDeclinedBanner({ card, at }) {
    return h("section", { class: "consent-declined", "aria-labelledby": "wire-beacon-declined-heading" },
      h("h3", { id: "wire-beacon-declined-heading", class: "consent-stamp" }, `CONSENT DECLINED · 0 bytes sent to ${card.beaconBase} · bridge not contacted`),
      h("p", {}, `You declined at ${at} UTC. Neither BeaconGrid nor HarborQuote (${card.peerOrigin}) was contacted: no manifest was read, no frame opened and no message posted.`));
  }

  static beaconStatus() {
    const { beacon, beaconDeclined } = WirePanel;
    if (beaconDeclined) {
      return [`3-site check declined at ${beaconDeclined.at} UTC · nothing sent`, "warn"];
    }
    const passed = beacon.assessment.checks.filter(check => check.ok).length;
    return beacon.assessment.verified
      ? [`HarborQuote verified across 3 sites · approved by you · ${beacon.audit.privateBytes} private bytes crossed · captured ${beacon.at} UTC`, "ok"]
      : [`3-site check: ${passed} of ${beacon.assessment.checks.length} checks passed · approved by you · ${beacon.audit.privateBytes} private bytes crossed · captured ${beacon.at} UTC`, "warn"];
  }

  /**
   * The 3-site result: the three origins with their round trips, the checks, the
   * directory's listing and what was sent.
   */
  static trust(run) {
    const { card, harbor, publisher, beacon, assessment, audit, sent } = run;
    const { entry, directory, checks, verified } = assessment;
    const time = value => (value === null || value === undefined ? "—" : WirePanel.ms(value));
    const port = (cls, name, origin, detail) => h("div", { class: `wire-port trio-port ${cls}` },
      s("svg", { class: "route-mark", viewBox: "0 0 24 24", "aria-hidden": "true" }, s("circle", { cx: 12, cy: 12, r: 9 }), s("circle", { cx: 12, cy: 12, r: 3.6, class: "core" })),
      h("span", { class: "wire-name" }, name),
      h("code", { class: "wire-origin" }, origin),
      ...detail.map(line => h("span", { class: "wire-detail mono" }, line)));
    const link = (ok, label) => h("div", { class: "trio-link", "data-tone": ok ? "ok" : "warn" },
      h("span", { class: "wire-track", "aria-hidden": "true" }),
      h("span", { class: "wire-meta" }, label));
    const calls = beacon.exchanges.map(exchange => `${exchange.name} ${exchange.status === "ok" ? time(exchange.latencyMs) : exchange.status}`);
    const origins = new Set([location.origin, card.peerOrigin, card.sharesOrigin ? "null" : card.beaconOrigin]).size;
    return h("section", { class: "trust", "aria-labelledby": "trust-heading" },
      h("header", { class: "trust-head" },
        h("h3", { id: "trust-heading" }, "3-site trust check · HarborQuote via BeaconGrid"),
        h("p", { class: `wire-verdict ${verified ? "ok" : "bad"}` }, `${verified ? "HarborQuote verified" : "Not fully verified"} · ${audit.privateBytes} private bytes crossed`)),
      h("div", { class: "trio" },
        port("peer-left", "HarborQuote", card.peerOrigin, [
          `bridge handshake ${time(harbor.handshakeMs)} · ${harbor.shared.length} reads`,
          `attestation ${publisher.state === "verified" ? "verified" : publisher.state} in ${time(publisher.ms)}`,
        ]),
        link(harbor.verified, "bridge + attestation"),
        port("home", "PortDesk", location.origin, ["this page · consent, guards, checks"]),
        link(beacon.verified, "search + state"),
        port("peer", "BeaconGrid", card.sharesOrigin ? "opaque sandbox origin" : card.beaconOrigin, [
          card.beaconBase.replace(/^https:\/\//, ""),
          `handshake ${time(beacon.handshakeMs)}`,
          ...calls,
        ])),
      h("p", { class: "trio-note" }, card.sharesOrigin
        ? `${origins} isolated browser origins. BeaconGrid is published on PortDesk's web origin, so its bridge ran sandboxed with an opaque origin of its own: it could not read PortDesk's storage, page or API key.`
        : `${origins} separate web origins.`),
      h("ul", { class: "checks trust-checks" }, ...checks.map(check => WirePanel.tick(check.ok, check.text))),
      entry
        ? h("dl", { class: "kv trust-listing" },
          h("dt", {}, "Listing"), h("dd", {}, `${entry.name} · ${entry.listing}`),
          h("dt", {}, "Address"), h("dd", { class: "mono" }, entry.url),
          h("dt", {}, "Declared"), h("dd", { class: "mono" }, entry.actions.join(", ") || "none"),
          h("dt", {}, "Directory"), h("dd", {}, directory ? `${directory.indexed} sites indexed, ${directory.callableByPeers} callable by others · snapshot ${directory.snapshotAt || "—"}` : "not reported"))
        : null,
      h("p", { class: "trust-bytes" }, audit.leaks.length
        ? `LEAK: ${audit.leaks.map(leak => leak.what).join(", ")}`
        : `0 private fields or values in ${audit.messages} messages sent on both bridge ports (${audit.bytes} bytes).`),
      h("details", { class: "trust-sent" },
        h("summary", {}, "Messages sent"),
        h("pre", { class: "mono", tabindex: "0" }, WirePanel.json(sent))));
  }

  static tick(ok, text) {
    return h("li", { class: ok ? "ok" : "warn" },
      s("svg", { class: "proof-mark", viewBox: "0 0 20 20", "aria-label": ok ? "Passed" : "Attention", role: "img" }, ok ? s("path", { d: "M4 10.5l4 4 8-9" }) : s("path", { d: "M5 5l10 10M15 5L5 15" })),
      h("span", {}, text));
  }

  // Partner text with its invisible characters made visible.
  static reveal(text) {
    return String(text)
      .replace(/[\u{E0020}-\u{E007E}]+/gu, run => `‹hidden: ${InjectionGuard.smuggled(run)}›`)
      .replace(InjectionGuard.INVISIBLE, character => `‹${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}›`);
  }

  /**
   * The injection drill: what the partner sent beside what PortDesk keeps, and why.
   */
  static injected({ drill }) {
    const { report } = drill;
    const hidden = report.quarantined.filter(item => item.smuggled);
    const rules = [...new Set(report.quarantined.flatMap(item => item.rules))];
    const item = text => WirePanel.tick(true, text);
    return h("section", { class: `leak inject${drill.blocked ? "" : " bad"}`, "aria-labelledby": "inject-heading" },
      h("header", { class: "leak-head" },
        h("h3", { id: "inject-heading", class: "leak-stamp" }, InjectionDrill.verdict(drill)),
        h("p", { class: "leak-bytes" }, h("strong", {}, `${report.stripped} invisible characters stripped`),
          h("span", {}, `${report.quarantined.length} strings quarantined · ${report.rejected.length} fields rejected`))),
      h("p", { class: "leak-reading" }, `Simulated: ${InjectionDrill.PARTNER} answers a quote request with a booking note that tries to take over the assistant. The reply goes through injection-guard.js exactly as a real bridge reply does. Nothing is sent.`),
      h("div", { class: "leak-diff" },
        h("figure", { class: "leak-col attempted" },
          h("figcaption", {}, h("strong", {}, "Received from the partner"), h("span", {}, "invisible characters shown as ‹code›")),
          h("pre", { class: "mono", tabindex: "0" }, WirePanel.reveal(WirePanel.json(drill.poisoned)))),
        h("figure", { class: "leak-col posted" },
          h("figcaption", {}, h("strong", {}, "Screened fields for review"), h("span", {}, "reply refused by injection-guard.js")),
          h("pre", { class: "mono", tabindex: "0" }, WirePanel.json(drill.kept)))),
      h("ul", { class: "checks inject-findings" },
        item(`Quarantined: ${rules.join(", ")}`),
        hidden.length ? item(`Hidden Unicode tag text decoded and quarantined: “${hidden.map(entry => entry.smuggled).join("; ")}”`) : null,
        item(`Rejected by the HarborQuote schema: ${report.rejected.filter(entry => entry.reason !== "required field missing").map(entry => `${entry.path} (${entry.reason})`).join("; ")}`),
        WirePanel.tick(drill.mutated.length === 0, drill.mutated.length ? `Changed: ${drill.mutated.join(", ")}` : `Filing unchanged: ${drill.fields} of ${drill.fields} fields. Public snapshot SHA-256 ${drill.fingerprint.after.slice(0, 16)}… before and after`),
        WirePanel.tick(drill.privateBytes === 0, `Even if a model obeyed: sly-guard strips ${drill.obeyed.length} private fields from the next message, so ${drill.privateBytes} private bytes would leave`)));
  }

  /**
   * :return: The 3-site check's outcome for the approver's screen, or null.
   */
  static beaconSummary() {
    const run = WirePanel.beacon;
    return run
      ? { ok: run.assessment.verified, text: run.assessment.verified ? `HarborQuote listed by BeaconGrid and publisher-attested (${run.at} UTC)` : `BeaconGrid check of HarborQuote incomplete (${run.at} UTC)` }
      : null;
  }

  /**
   * The proof shown after a decline.
   *
   * :param declined: {peerOrigin, at}.
   */
  static declinedBanner({ peerOrigin, at }) {
    return h("section", { class: "consent-declined", "aria-labelledby": "wire-declined-heading" },
      h("h3", { id: "wire-declined-heading", class: "consent-stamp" }, `CONSENT DECLINED · 0 bytes sent to ${peerOrigin} · bridge not contacted`),
      h("p", {}, `You declined at ${at} UTC. PortDesk stopped before reading HarborQuote's manifest, so it opened no bridge frame or MessagePort and posted no message.`));
  }

  /**
   * The handshake's status line: the verdict, the calls and what became of the quote.
   */
  static summary() {
    const { report, at } = WirePanel.result;
    const [text] = WirePanel.verdict(report);
    if (report.error) {
      return `${text}: ${report.error}`;
    }
    const times = report.exchanges.filter(exchange => exchange.latencyMs !== null);
    const quoted = { ready: " · quote ready to attach", attached: " · quote attached to Form PD-1" }[WirePanel.offer(WirePanel.result, App.page)?.state] || "";
    return `${text} · approved by you · ${times.length} call${times.length === 1 ? "" : "s"} to HarborQuote · captured ${at} UTC${quoted}`;
  }

  /**
   * The freight quote a handshake brought back, and whether the filing can take it.
   *
   * :param result: WirePanel.result.
   * :param desk: App.page.
   * :return: null without a quote from a verified origin, otherwise {state: "ready",
   *   "attached", "stale" or "sealed", token, quoteId, total, note}.
   */
  static offer(result, desk) {
    const report = result?.report;
    const voyage = report?.verified ? report.exchanges.find(exchange => exchange.name === "quote_voyage" && exchange.status === "ok") : null;
    const token = voyage?.received?.value?.quoteToken;
    const parsed = token ? CustomsEngine.parseQuoteToken(token) : null;
    if (!parsed?.ok) {
      return null;
    }
    const { quote } = parsed;
    const offer = { token: quote.token, quoteId: quote.quoteId, total: CustomsEngine.usd(quote.totalCents) };
    const attached = desk.filing.freightQuote?.token === quote.token;
    // A sealed filing is settled; a draft must still match the cargo the quote priced.
    const problems = desk.sealed ? [] : CustomsEngine.quoteProblems(quote, desk.filing.destination, CustomsEngine.profile(desk.filing.lines), desk.today().iso);
    if (problems.length) {
      return { ...offer, state: "stale", note: `${problems.join(" ")} Run the handshake again.` };
    }
    if (attached) {
      return { ...offer, state: "attached", note: desk.publicQuote(desk.filing.freightQuote).provenance.label };
    }
    return desk.sealed
      ? { ...offer, state: "sealed", note: "This filing is sealed with another quote." }
      : { ...offer, state: "ready", note: `${quote.quoteId} · priced for this cargo. Attaching sends nothing.` };
  }

  /**
   * The handshake's quote, with one click to attach it to the filing.
   *
   * :return: An element, or null when the run brought no quote.
   */
  static quoteBanner() {
    const offer = WirePanel.offer(WirePanel.result, App.page);
    if (!offer) {
      return null;
    }
    let action = null;
    if (offer.state === "ready") {
      action = h("button", { type: "button", class: "button-crimson", id: "wire-attach", onclick: () => WirePanel.attach() }, "Attach Quote to Filing");
    } else if (offer.state === "attached") {
      const { steps, next } = ClearanceJourney.steps(App.page.getExportState());
      const label = App.page.sealed ? "View the seal" : `Next: ${steps.find(step => step.id === next).title}`;
      action = h("button", { type: "button", class: "button-outline", id: "wire-next", onclick: () => DeskView.goToStep(next) }, `${label} →`);
    }
    return h("div", { class: `wire-quote ${offer.state}`, id: "wire-quote" },
      h("p", {},
        h("strong", {}, offer.state === "attached" ? `Attached to Form PD-1 · ${offer.total} freight` : `HarborQuote quoted ${offer.total} freight`),
        h("span", {}, offer.note)),
      action);
  }

  /**
   * Redraw the quote banner and status after the filing changed, leaving the run as it is.
   */
  static syncQuote() {
    const banner = $("wire-quote");
    if (!banner) {
      return;
    }
    banner.replaceWith(WirePanel.quoteBanner());
    if (WirePanel.latest === "handshake" && !WirePanel.declined) {
      WirePanel.status(WirePanel.summary(), WirePanel.verdict(WirePanel.result.report)[1]);
    }
  }

  /**
   * Attach the handshake's quote to the filing.
   */
  static attach() {
    const desk = App.page;
    const offer = WirePanel.offer(WirePanel.result, desk);
    if (offer?.state !== "ready") {
      return;
    }
    // Attaching the run's own quote changes nothing that was sent, so a current run stays so.
    const current = [WirePanel.result, WirePanel.guard].filter(run => run?.version === desk.version);
    const attached = desk.addOrUpdateCargo({ freightQuoteToken: offer.token, quoteSource: "wire" });
    if (!attached.ok) {
      WirePanel.status(attached.reason, "bad");
      return;
    }
    for (const run of current) {
      run.version = desk.version;
    }
    WirePanel.markStale();
    $("freight-error").textContent = "";
    $("wire-next")?.focus({ preventScroll: true });
  }

  /**
   * The two origins, the port between them and the verdict.
   */
  static flow(report, verdict, tone) {
    const port = (cls, name, origin, detail) => h("div", { class: `wire-port ${cls}` },
      s("svg", { class: "route-mark", viewBox: "0 0 24 24", "aria-hidden": "true" }, s("circle", { cx: 12, cy: 12, r: 9 }), s("circle", { cx: 12, cy: 12, r: 3.6, class: "core" })),
      h("span", { class: "wire-name" }, name),
      h("code", { class: "wire-origin" }, origin),
      h("span", { class: "wire-detail" }, detail));
    const meta = [
      report.handshakeMs === null ? null : `handshake ${WirePanel.ms(report.handshakeMs)}`,
      report.shared.length ? `${report.shared.length} reads shared with this origin` : null,
      report.peerOrigin === location.origin ? "both on one origin" : null,
    ].filter(Boolean).join(" · ");
    return h("div", { class: "wire-flow", "data-tone": tone },
      port("home", "PortDesk", location.origin, "this page"),
      h("div", { class: "wire-link" },
        h("span", { class: "wire-caption" }, "postMessage over a MessageChannel"),
        h("span", { class: "wire-track", "aria-hidden": "true" }),
        h("strong", { class: `wire-chip ${tone}` }, verdict),
        h("span", { class: "wire-meta mono" }, meta)),
      port("peer", "HarborQuote", report.peerOrigin, "bridge/action-bridge.html, hidden frame"));
  }

  static ms(value) {
    return `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
  }

  /**
   * One button per call, with its exact action name, status and round-trip time.
   */
  static calls(report) {
    return h("div", { class: "wire-calls", role: "group", "aria-label": "Calls made" }, ...report.exchanges.map((exchange, index) => {
      const [label, tone] = STATUS[exchange.status];
      return h("button", { type: "button", class: "wire-call", "data-call": exchange.name, "aria-pressed": String(exchange.name === WirePanel.selected), onclick: () => WirePanel.select(exchange.name) },
        h("span", { class: "wire-no mono" }, String(index + 1).padStart(2, "0")),
        h("span", { class: "wire-action mono" }, exchange.name),
        h("span", { class: `wire-chip ${tone}` }, label),
        h("span", { class: "wire-ms mono" }, exchange.latencyMs === null ? "not sent" : WirePanel.ms(exchange.latencyMs)));
    }));
  }

  static select(name) {
    WirePanel.selected = name;
    WirePanel.render();
    $("wire-body").querySelector(`[data-call="${name}"]`)?.focus();
  }

  /**
   * The selected call: a one-line reading of the reply, then both messages as they were.
   */
  static exchange(report) {
    const exchange = report.exchanges.find(entry => entry.name === WirePanel.selected) || report.exchanges[0];
    const pane = (cls, title, route, message) => h("figure", { class: `wire-pane ${cls}` },
      h("figcaption", {}, h("strong", {}, title), h("span", {}, route)),
      h("pre", { class: "mono", tabindex: "0" }, message ? WirePanel.json(message) : "No message."));
    return h("div", { class: "wire-exchange" },
      h("p", { class: "wire-reading" }, WirePanel.reading(exchange)),
      h("div", { class: "wire-panes" },
        pane("sent", "Sent across postMessage", "PortDesk → HarborQuote", exchange.sent),
        pane("received", "Returned", "HarborQuote → PortDesk", exchange.received)));
  }

  /**
   * The reply in one sentence.
   */
  static reading(exchange) {
    if (exchange.status !== "ok") {
      return exchange.reason || "The call did not succeed.";
    }
    if (exchange.screen) {
      return `injection-guard.js removed ${exchange.screen.rejected.length} field(s) and quarantined ${exchange.screen.quarantined.length} string(s) from this reply.`;
    }
    const value = exchange.received.value;
    if (exchange.name === "quote_voyage") {
      const { cutoffDate, departureDate, transitDays, availableDate } = value.voyage;
      return `${value.total} freight · cutoff ${cutoffDate} · departs ${departureDate} · ${transitDays} d transit · available ${availableDate}`;
    }
    return `Of ${value.freightTotal} freight, the exporter pays ${value.incoterms.map(row => `${row.sellerPays} under ${row.incoterm}`).join(", ")}.`;
  }

  /**
   * The leak guard verdict: the attempted arguments with the private ones struck through,
   * beside the payload that was posted.
   */
  static leak({ probe, unreachable }) {
    const leaked = WirePanel.leaked(probe);
    const stripped = probe.privateFields.length;
    const exchange = probe.report.exchanges[0];
    let reading;
    if (!probe.safe) {
      reading = "The guard failed its dry run, so nothing was posted.";
    } else if (!probe.posted) {
      reading = `${unreachable || probe.report.error || exchange?.reason || "No message was sent."} Nothing was posted; this is the call sly-guard would post.`;
    } else if (exchange.status === "ok") {
      reading = `sly-guard rebuilt quote_voyage from its public allowlist before postMessage. HarborQuote answered the clean call in ${WirePanel.ms(exchange.latencyMs)}: ${WirePanel.reading(exchange)}`;
    } else {
      reading = `sly-guard rebuilt quote_voyage from its public allowlist before postMessage. HarborQuote: ${exchange.reason}`;
    }
    const shown = value => (Array.isArray(value) ? value.join(", ") : String(value));
    const rows = probe.attempted.map(argument => h("tr", { class: argument.blocked ? "blocked" : "" },
      h("th", { scope: "row", class: "mono" }, argument.blocked ? h("del", {}, argument.field) : argument.field),
      h("td", { class: "mono" }, shown(argument.value)),
      h("td", { class: "leak-mark" }, argument.blocked ? "stripped" : argument.private ? "LEAKED" : "allowed")));
    return h("section", { class: `leak${leaked ? " bad" : ""}`, "aria-labelledby": "leak-heading" },
      h("header", { class: "leak-head" },
        h("h3", { id: "leak-heading", class: "leak-stamp" }, leaked ? "LEAK · private values were not stripped" : `BLOCKED BEFORE WIRE · ${stripped} private field${stripped === 1 ? "" : "s"} stripped`),
        h("p", { class: "leak-bytes" }, h("strong", {}, `${probe.audit.privateBytes} private bytes crossed postMessage`),
          h("span", {}, `${probe.attemptedBytes} private bytes attempted · ${probe.audit.bytes} bytes posted`))),
      h("p", { class: "leak-reading" }, reading),
      h("div", { class: "leak-diff" },
        h("figure", { class: "leak-col attempted" },
          h("figcaption", {}, h("strong", {}, "Attempted quote_voyage"), h("span", {}, probe.canary ? "private values attached · nonce is a stand-in" : "private values attached")),
          h("table", { "aria-label": "Arguments attempted" },
            h("thead", { class: "visually-hidden" }, h("tr", {}, ...["Argument", "Value", "Guard"].map(text => h("th", { scope: "col" }, text)))),
            h("tbody", {}, ...rows))),
        h("figure", { class: "leak-col posted" },
          h("figcaption", {}, h("strong", {}, probe.posted ? "Posted across postMessage" : "Would be posted"), h("span", {}, probe.posted ? "read back from the bridge port" : "the allowlisted payload")),
          h("pre", { class: "mono", tabindex: "0" }, probe.payload ? WirePanel.json(probe.payload) : "Withheld."))));
  }

  /**
   * What this panel measured, for the audit export. The injection drill is local and
   * deterministic, so it runs as the export is written.
   *
   * :return: {handshake, leakGuard, beacon, injection}; the first three are null until
   *   they ran.
   */
  static evidence() {
    const { result, guard, beacon } = WirePanel;
    const drill = InjectionDrill.run(App.page);
    return {
      handshake: result?.audit.messages ? { at: result.at, peerOrigin: result.report.peerOrigin, messages: result.audit.messages, bytes: result.audit.bytes, privateBytes: result.audit.privateBytes } : null,
      leakGuard: guard?.probe.safe ? { at: guard.at, stripped: guard.probe.privateFields.length, privateBytes: guard.probe.audit.privateBytes, posted: guard.probe.posted } : null,
      beacon: beacon
        ? { at: beacon.at, peerOrigin: beacon.card.peerOrigin, beaconBase: beacon.card.beaconBase, verified: beacon.assessment.verified, passed: beacon.assessment.checks.filter(check => check.ok).length, checks: beacon.assessment.checks.length, messages: beacon.audit.messages, privateBytes: beacon.audit.privateBytes, sandboxed: beacon.card.sharesOrigin }
        : null,
      injection: {
        screened: InjectionGuard.stats.screened,
        stripped: InjectionGuard.stats.stripped,
        quarantined: InjectionGuard.stats.quarantined,
        rejected: InjectionGuard.stats.rejected,
        drill: {
          blocked: drill.blocked,
          stripped: drill.report.stripped,
          quarantined: drill.report.quarantined.length,
          rules: [...new Set(drill.report.quarantined.flatMap(item => item.rules))],
          rejected: drill.report.rejected.length,
          mutated: drill.mutated.length,
          privateBytes: drill.privateBytes,
        },
      },
    };
  }

  /**
   * A message as JSON packed to the pane: short members share a line while they fit, so
   * a call's arguments are all visible at once.
   *
   * :param value: A JSON value.
   * :param indent: The current indent.
   * :param lead: Characters already on the line, such as the member's name.
   * :return: The JSON text.
   */
  static json(value, indent = 0, lead = 0) {
    const flat = WirePanel.flat(value);
    if (!value || typeof value !== "object" || indent + lead + flat.length <= WirePanel.LINE) {
      return flat;
    }
    const array = Array.isArray(value);
    const inner = indent + 2;
    const lines = [];
    for (const [key, child] of Object.entries(value)) {
      const name = array ? "" : `${JSON.stringify(key)}: `;
      const member = `${name}${WirePanel.json(child, inner, name.length)}`;
      const last = lines.at(-1);
      if (last !== undefined && !last.includes("\n") && !member.includes("\n") && inner + last.length + 2 + member.length <= WirePanel.LINE) {
        lines[lines.length - 1] = `${last}, ${member}`;
      } else {
        lines.push(member);
      }
    }
    return `${array ? "[" : "{"}\n${lines.map(line => `${" ".repeat(inner)}${line}`).join(",\n")}\n${" ".repeat(indent)}${array ? "]" : "}"}`;
  }

  /**
   * JSON on one line, with a space after each comma and colon.
   */
  static flat(value) {
    if (!value || typeof value !== "object") {
      return JSON.stringify(value);
    }
    return Array.isArray(value)
      ? `[${value.map(item => WirePanel.flat(item)).join(", ")}]`
      : `{${Object.entries(value).map(([key, child]) => `${JSON.stringify(key)}: ${WirePanel.flat(child)}`).join(", ")}}`;
  }

  /**
   * The sly_data boundary: what crossed on the left, what stayed on the right.
   */
  static audit({ report, audit, ledger, crossed }) {
    const clean = audit.messages > 0 && !audit.leaks.length;
    const verdict = !audit.messages
      ? "Nothing was sent, so there is nothing to audit."
      : clean
        ? `0 private fields or values in ${audit.messages} message${audit.messages === 1 ? "" : "s"} sent on the bridge port (${audit.bytes} bytes).`
        : `LEAK: ${audit.leaks.map(leak => `${leak.what} at ${leak.path}`).join("; ")}`;
    const matches = secret => audit.leaks.filter(leak => leak.what === secret.key || secret.names.includes(leak.what)).length;
    const column = (cls, title, sub, head, rows) => h("div", { class: `wire-col ${cls}` },
      h("p", { class: "wire-col-title" }, h("strong", {}, title), h("span", {}, sub)),
      h("table", { "aria-label": title },
        h("thead", { class: "visually-hidden" }, h("tr", {}, ...head.map(text => h("th", { scope: "col" }, text)))),
        h("tbody", {}, ...rows)));
    const sent = audit.messages > 0;
    return h("section", { class: "wire-audit", "aria-labelledby": "wire-audit-heading" },
      h("header", { class: "wire-audit-head" },
        h("h3", { id: "wire-audit-heading" }, h("code", {}, "sly_data"), " privacy boundary audit"),
        h("p", { class: `wire-verdict ${clean ? "ok" : sent ? "bad" : ""}` }, verdict)),
      h("div", { class: "wire-diff" },
        column("crossed", "Crossed the wire", "Read back from the sent messages", ["Fact", "Value"], crossed.map(row => h("tr", {},
          h("th", { scope: "row" }, row.label),
          h("td", { class: "mono" }, row.value === null || !sent ? "not sent" : row.value)))),
        column("locked", "Locked in sly_data", `Never sent to ${new URL(report.peerOrigin).host}`, ["Field", "Value here", "In sent messages"], ledger.map(secret => h("tr", {},
          h("th", { scope: "row", class: "mono" }, secret.key),
          h("td", { class: "mono" }, secret.masked),
          h("td", { class: `wire-hits mono${sent && matches(secret) ? " bad" : ""}` }, sent ? `${matches(secret)} matches` : "—"))))));
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  WirePanel.mount().catch(error => console.error("Cross-Origin Wire setup failed", error));
}
