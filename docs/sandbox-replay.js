// Recorded replay: a deterministic sandbox for visitors without an LLM key. It plays back
// the tool calls of a recorded PortDesk session, in order, with no model. Each call runs
// live: PortDesk's own actions through the runtime's ActionRegistry (the same receipts
// the model gets), HarborQuote's quote through HarborQuote's real action bridge after the
// consent card, and the seal through the same confirmation dialog the assistant gets.
// Arguments that depend on earlier results (version, total, quote token) are taken from
// those live results, as the model would take them. Only a person may mark documents as on
// file, so the step that does it here is labelled as a demo operator's sign-off.
// Live agent delegation, with a model, runs in the chat on the visitor's own key.
import { App } from "./app.js";
import { ActionRegistry } from "./runtime/actions.js";
import { registerActions } from "./site-actions.js";
import { HarborQuoteClient } from "./harborquote-client.js";
import { h, DeskView } from "./desk-view.js";

/**
 * Plays the recorded session.
 */
export class SandboxReplay {
  static DECLARANT = "Nguyen Thi Lan";
  static SIGN_OFF = "Demo operator sign-off (physical docs confirmed)";
  static PAUSE_MS = 380;
  static running = false;

  /**
   * The recorded session: who called which tool, with which arguments.
   */
  static SCRIPT = [
    { agent: "portdesk_desk", tool: "get_export_state", effect: "read", args: () => ({}) },
    { agent: "portdesk_desk", tool: "classify_and_calculate_duties", effect: "read", args: () => ({ sku: "SHRIMP-1620", destination: "EU" }) },
    { agent: "portdesk_desk", tool: "add_or_update_cargo", effect: "write", args: () => ({ destination: "EU", incoterm: "CIF", lines: [{ sku: "SHRIMP-1620", quantity: 1200 }, { sku: "TUNA-LOIN-YF", quantity: 320 }] }) },
    { agent: "portdesk_desk", tool: "harborquote", effect: "partner", partner: true },
    { agent: "harborquote_desk", tool: "quote_freight_shipment", effect: "read", remote: true },
    { agent: "portdesk_desk", tool: "add_or_update_cargo", effect: "write", args: memory => ({ freightQuoteToken: memory.quote.quoteToken }) },
    { agent: "demo operator", tool: SandboxReplay.SIGN_OFF, effect: "page", page: true },
    { agent: "customs_sealing_officer", tool: "preview_clearance_filing", effect: "read", args: () => ({}) },
    { agent: "customs_sealing_officer", tool: "seal_customs_filing", effect: "irreversible", args: memory => ({ expectedVersion: memory.preview.version, expectedTotalPayableUsd: memory.preview.totalPayableUsd, declarantName: SandboxReplay.DECLARANT }) },
    { agent: "you, on the page", tool: "verify signature", effect: "page", verify: true },
  ];

  /**
   * A registry with this page's actions, as the runtime builds it.
   *
   * :return: A promise of {registry, scope}.
   */
  static async registry() {
    const registry = new ActionRegistry();
    const scope = { base: new URL("./", import.meta.url).href.replace(/\/$/, ""), network: "portdesk" };
    await registerActions({ register: definition => registry.register(scope, definition) });
    return { registry, scope };
  }

  /**
   * Run one page action through the registry and return its receipt.
   *
   * :param registry: The registry.
   * :param scope: Its scope.
   * :param name: The action name.
   * :param args: The arguments.
   * :return: A promise of the receipt, or {status: "cancelled"}.
   */
  static async call(registry, scope, name, args) {
    const entry = registry.catalog(scope).find(item => item.name === name);
    const plan = registry.prepare({ kind: "action", action: entry.ref, arguments: args });
    const confirm = async items => {
      if (items.every(item => item.effect !== "irreversible")) {
        return true;
      }
      const { AssistantMount } = await import("./site.js");
      if (AssistantMount.defaultReview) {
        return AssistantMount.review(items);
      }
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      return new Promise(resolve => AssistantMount.openDialog(content, resolve));
    };
    const receipts = await registry.execute(plan, confirm, `replay-${Date.now()}`);
    return receipts ? receipts[0] : { status: "cancelled" };
  }

  /**
   * Ask on the runtime's consent card when the assistant is mounted, or on the page's.
   *
   * :param base: The partner folder for this request.
   * :param requestText: The partner request.
   * :param payload: The fields that will be sent.
   * :return: A promise of "allow", "always" or "decline".
   */
  static async consent(base, requestText, payload) {
    const { AssistantMount } = await import("./site.js");
    if (AssistantMount.engine && typeof AssistantMount.engine.onConsent === "function") {
      document.getElementById("ns-msgs")?.scrollIntoView({ block: "nearest" });
      return AssistantMount.engine.onConsent({
        kind: "network",
        peerLabel: HarborQuoteClient.LABEL,
        peerOrigin: new URL(base).host,
        requestText: requestText,
        est: { totalTokens: Math.ceil(requestText.length / 4), costText: null },
      });
    }
    return HarborQuoteClient.askConsent({ label: HarborQuoteClient.LABEL, host: new URL(base).host, requestText, payload });
  }

  /**
   * Add a step row to the log.
   *
   * :param step: The script step.
   * :param index: Its position.
   * :return: {row, done(status, text, privateText)}.
   */
  static row(step, index) {
    const summary = h("span", { class: "step-summary" }, "running…");
    const row = h("li", { class: "step running" },
      h("span", { class: "step-no mono" }, String(index + 1).padStart(2, "0")),
      h("span", { class: "step-body" },
        h("span", { class: "step-agent" }, step.agent),
        h("span", { class: "step-tool mono" }, step.page || step.verify ? step.tool : (step.partner ? "harborquote (partner network)" : `website_${step.tool}`)),
        summary),
      h("span", { class: `effect ${step.effect}` }, step.effect));
    document.getElementById("replay-steps").append(row);
    row.scrollIntoView({ block: "nearest" });
    return {
      row,
      done(status, text, privateText) {
        row.className = `step ${status}`;
        summary.textContent = text;
        if (privateText) {
          summary.append(h("span", { class: "private-note" }, h("strong", {}, "Private to you: "), privateText));
        }
      },
    };
  }

  static pause() {
    return new Promise(resolve => setTimeout(resolve, SandboxReplay.PAUSE_MS));
  }

  /**
   * Play the whole session.
   */
  static async run() {
    if (SandboxReplay.running) {
      return;
    }
    SandboxReplay.running = true;
    // The role stays put while the replay runs on the declarant's desk.
    const buttons = [document.getElementById("replay-start"), document.getElementById("replay-start-top"), ...document.querySelectorAll('input[name="persona"]')];
    for (const button of buttons) {
      button.disabled = true;
    }
    document.getElementById("replay-steps").replaceChildren();
    try {
      // The recording starts from a fresh draft, so every step gives the same result.
      const fresh = App.page.startNewFiling();
      if (!fresh.ok) {
        document.getElementById("replay-steps").append(h("li", { class: "step failed" }, h("span", { class: "step-summary" }, fresh.reason)));
        return;
      }
      const { registry, scope } = await SandboxReplay.registry();
      const memory = {};
      for (const [index, step] of SandboxReplay.SCRIPT.entries()) {
        const log = SandboxReplay.row(step, index);
        await SandboxReplay.pause();
        if (step.partner) {
          const request = App.page.freightRequest("OCEAN");
          memory.request = request;
          memory.peerBase = await HarborQuoteClient.base();
          const answer = await SandboxReplay.consent(memory.peerBase, request.requestText, request.args);
          if (answer !== "allow" && answer !== "always") {
            log.done("cancelled", "You declined on the consent card. Nothing was sent to HarborQuote, so the replay stops here.");
            return;
          }
          log.done("succeeded", `You allowed it. Request: “${request.requestText}”`);
          continue;
        }
        if (step.remote) {
          const receipt = await HarborQuoteClient.fetchQuote(memory.request.args, memory.peerBase);
          if (receipt.status !== "succeeded" || receipt.result.ok === false) {
            log.done("failed", receipt.result?.reason || receipt.error || "HarborQuote did not answer.");
            return;
          }
          memory.quote = receipt.result;
          log.done("succeeded", `${receipt.result.quoteId} · ${receipt.result.total} · ${receipt.result.equipment} · first sailing ${receipt.result.sailings[0].departure} · token digest ${receipt.result.quoteToken.split(".").pop()}`);
          continue;
        }
        if (step.page) {
          const docs = App.page.documents();
          for (const doc of docs) {
            App.page.attestDocument(doc.id, true);
          }
          log.done("succeeded", `Simulated for this demo: the replay ticked ${docs.length} boxes where the exporter would first check the paper documents. In real use only a person can tick them; the assistant has no tool for it.`);
          continue;
        }
        if (step.verify) {
          // The same check as the Verify signature button on Form PD-1, so its badge updates.
          const check = await DeskView.verify("genuine");
          log.done(check.valid ? "succeeded" : "failed", `${check.reason} The seal is stamped on Form PD-1.`);
          continue;
        }
        const receipt = await SandboxReplay.call(registry, scope, step.tool, step.args(memory));
        const result = receipt.result || {};
        const privateText = receipt.slyData ? Object.values(receipt.slyData).join(" ") : null;
        if (receipt.status === "cancelled") {
          log.done("cancelled", "You kept the filing as a draft. Nothing was sealed.");
          return;
        }
        if (receipt.status !== "succeeded" || result.ok === false) {
          log.done("failed", result.reason || receipt.error || "The action did not run.");
          return;
        }
        log.done("succeeded", SandboxReplay.describe(step.tool, result, memory), privateText);
      }
    } catch (error) {
      document.getElementById("replay-steps").append(h("li", { class: "step failed" }, h("span", { class: "step-summary" }, `Replay stopped: ${error.message}`)));
      console.error("Replay failed", error);
    } finally {
      SandboxReplay.running = false;
      for (const button of buttons) {
        button.disabled = false;
      }
    }
  }

  /**
   * Summarize a page action's result for the log.
   *
   * :param tool: The action name.
   * :param result: Its result.
   * :param memory: Results kept for later steps.
   * :return: The summary text.
   */
  static describe(tool, result, memory) {
    if (tool === "get_export_state") {
      return `Draft v${result.version} · ${result.lines.length} lines · ${result.destinationName} · ${result.incoterm}`;
    }
    if (tool === "classify_and_calculate_duties") {
      return `HS ${result.hsCode} · MFN ${result.mfnRate} → ${result.agreement} ${result.preferentialRate} · ${result.requiredDocuments.length} documents`;
    }
    if (tool === "add_or_update_cargo") {
      return `v${result.version} · ${result.changes.join(", ")}`;
    }
    if (tool === "preview_clearance_filing") {
      memory.preview = result;
      return `Ready · v${result.version} · duties ${result.importDuties} · exporter pays ${result.totalPayable} under ${result.incoterm} · margin guardrail ${result.marginGuardrail}`;
    }
    if (tool === "seal_customs_filing") {
      return `${result.filingId} · SHA-256 ${result.manifestDigest.slice(0, 16)}… · signature ${result.signature}`;
    }
    return "done";
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  document.getElementById("replay-start").addEventListener("click", () => SandboxReplay.run());
  document.getElementById("replay-start-top").addEventListener("click", () => {
    document.getElementById("replay").scrollIntoView({ behavior: "smooth", block: "start" });
    SandboxReplay.run();
  });
}
