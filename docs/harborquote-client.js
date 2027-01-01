// The page's own path to HarborQuote: the "Request quote" button asks the visitor on a
// consent card, then calls HarborQuote's shared read through HarborQuote's action bridge,
// with the runtime's own ActionRegistry and registerRemoteActions, exactly as the runtime
// does after a visitor allows a partner call. Only the lane, mode, cargo class, weight
// and volume are sent. sly-guard.js checks every message on the way out, and track() keeps
// a receipt for each quote token on the way back.
import { App } from "./app.js";
import "./sly-guard.js";
import { ActionRegistry } from "./runtime/actions.js";
import { ActionBridgeClient, registerRemoteActions } from "./runtime/action-transport.js";
import { h } from "./desk-view.js";

const TRACKED = Symbol.for("portdesk.quote-receipts");

/**
 * Finds HarborQuote, asks the visitor, and fetches quotes over the action bridge.
 */
export class HarborQuoteClient {
  static LABEL = "HarborQuote Freight Desk";
  static OVERRIDE_KEY = "portdesk.harborquoteBase";
  static networkUrl = null;
  static registry = new ActionRegistry();
  // The desk that keeps this page session's quote receipts.
  static desk = App.page;

  /**
   * Read the partner's network URL from this site's published network file.
   *
   * :return: A promise of the network URL, such as http://localhost:8081/harborquote.
   */
  static async discover() {
    if (HarborQuoteClient.networkUrl) {
      return HarborQuoteClient.networkUrl;
    }
    const response = await fetch(new URL("./portdesk.network.json", import.meta.url));
    const network = await response.json();
    const labels = network.link_labels || {};
    HarborQuoteClient.networkUrl = Object.keys(labels).find(url => labels[url] === HarborQuoteClient.LABEL) || Object.keys(labels)[0];
    return HarborQuoteClient.networkUrl;
  }

  /**
   * The folder that holds HarborQuote's agent-manifest.json: the visitor's override, or
   * the published network URL without its network name.
   *
   * :return: A promise of the folder URL, without a trailing slash.
   */
  static async base() {
    let override = null;
    try {
      override = localStorage.getItem(HarborQuoteClient.OVERRIDE_KEY);
    } catch (error) {
      override = null;
    }
    if (override) {
      return override.replace(/\/$/, "");
    }
    const url = await HarborQuoteClient.discover();
    return url.slice(0, url.lastIndexOf("/"));
  }

  /**
   * :param origin: A bridge's origin.
   * :return: A promise of true for HarborQuote's: the published partner, or the folder the
   *   visitor set under Partner address.
   */
  static async isHarborQuote(origin) {
    const urls = [await HarborQuoteClient.discover(), await HarborQuoteClient.base()];
    return urls.some(url => new URL(url).origin === origin);
  }

  /**
   * Keep a receipt for each quote token that HarborQuote's action bridge returns, whoever
   * asked: the Request quote button, the replay, the Cross-Origin Wire or the assistant's
   * partner agent. The runtime's bridge client gives its port only to the origin of its
   * URL, so a reply on it comes from that origin. Safe to call twice.
   *
   * :param Client: A class with url and request(type, payload), as ActionBridgeClient.
   */
  static track(Client = ActionBridgeClient) {
    if (Object.hasOwn(Client.prototype, TRACKED)) {
      return;
    }
    const request = Client.prototype.request;
    Client.prototype.request = async function trackedRequest(type, payload = {}) {
      const value = await request.call(this, type, payload);
      if (type === "execute" && typeof value?.quoteToken === "string") {
        try {
          const origin = new URL(this.url).origin;
          if (await HarborQuoteClient.isHarborQuote(origin)) {
            HarborQuoteClient.desk.recordBridgeQuote({ token: value.quoteToken, origin, action: payload.name });
          }
        } catch (error) {
          // Without a receipt the token shows as external, which claims less.
        }
      }
      return value;
    };
    Object.defineProperty(Client.prototype, TRACKED, { value: true });
  }

  /**
   * Show a consent card before any contact, in the runtime's words: who, where and what.
   *
   * :param info: {label, host, requestText, payload}.
   * :return: A promise of "allow" or "decline".
   */
  static askConsent(info) {
    const dialog = document.getElementById("consent-dialog");
    return new Promise(resolve => {
      const allow = h("button", { type: "button", class: "button-ink", onclick: () => dialog.close("allow") }, "Send this request");
      const decline = h("button", { type: "button", class: "button-outline", onclick: () => dialog.close("decline") }, `Don't contact ${info.label}`);
      dialog.replaceChildren(
        h("p", { class: "form-no" }, "Consent card · partner site"),
        h("h2", { id: "consent-heading", tabindex: "-1" }, `Contact ${info.label}?`),
        h("p", {}, "PortDesk will ask ", h("strong", {}, info.label), " at ", h("code", {}, info.host), " for a freight quote. Nothing is sent until you choose."),
        h("p", { class: "fine" }, "Request"),
        h("pre", { class: "mono request" }, info.requestText),
        h("p", { class: "fine" }, "Sent fields"),
        h("pre", { class: "mono request" }, JSON.stringify(info.payload, null, 2)),
        h("p", { class: "fine" }, "Never sent: unit prices, wholesale costs, margin, tax ID, names."),
        h("div", { class: "row" }, allow, decline),
      );
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "allow" ? "allow" : "decline"), { once: true });
      dialog.returnValue = "";
      dialog.showModal();
      dialog.querySelector("h2").focus();
    });
  }

  /**
   * Run HarborQuote's quote_freight_shipment through its action bridge.
   *
   * :param args: The quote request (lane, mode, class, kg, m³).
   * :param approvedBase: The partner folder shown at consent.
   * :return: A promise of the runtime receipt.
   */
  static async fetchQuote(args, approvedBase) {
    // Another tab can change the saved partner while the consent card is open.
    if (approvedBase !== await HarborQuoteClient.base()) {
      return { status: "failed", error: "The HarborQuote address changed. Request a new quote to review the new address." };
    }
    const response = await fetch(`${approvedBase}/agent-manifest.json`, { redirect: "error" });
    if (!response.ok) {
      throw new Error(`HarborQuote's manifest answered ${response.status}.`);
    }
    const manifest = await response.json();
    const scope = { base: approvedBase, network: manifest.networks[0].name };
    await registerRemoteActions(HarborQuoteClient.registry, scope, manifest);
    const entry = HarborQuoteClient.registry.catalog(scope).find(item => item.name === "quote_freight_shipment");
    if (!entry) {
      throw new Error("HarborQuote's bridge does not share quote_freight_shipment with this site.");
    }
    const plan = HarborQuoteClient.registry.prepare({ kind: "action", action: entry.ref, arguments: args });
    const receipts = await HarborQuoteClient.registry.execute(plan, async () => true, `portdesk-page-${Date.now()}`);
    return receipts[0];
  }

  /**
   * The page's "Request quote" button.
   *
   * :param event: The form's submit event.
   */
  static async onRequest(event) {
    event.preventDefault();
    const error = document.getElementById("freight-error");
    const button = document.getElementById("freight-request");
    const mode = document.getElementById("freight-mode").value;
    const request = App.page.freightRequest(mode);
    if (!request.ok) {
      error.textContent = request.reason;
      return;
    }
    error.textContent = "";
    const base = await HarborQuoteClient.base();
    const answer = await HarborQuoteClient.askConsent({ label: HarborQuoteClient.LABEL, host: new URL(base).host, requestText: request.requestText, payload: request.args });
    if (answer !== "allow") {
      error.textContent = "You declined, so nothing was sent to HarborQuote.";
      return;
    }
    button.disabled = true;
    button.textContent = "Asking HarborQuote…";
    try {
      const receipt = await HarborQuoteClient.fetchQuote(request.args, base);
      if (receipt.status !== "succeeded" || receipt.result.ok === false) {
        error.textContent = receipt.result?.reason || receipt.error || "HarborQuote did not answer.";
        return;
      }
      const attached = App.page.addOrUpdateCargo({ freightQuoteToken: receipt.result.quoteToken, quoteSource: "page" });
      error.textContent = attached.ok ? "" : attached.reason;
    } catch (failure) {
      error.textContent = `Could not reach HarborQuote: ${failure.message}`;
    } finally {
      button.disabled = false;
      button.textContent = "Request quote";
    }
  }

  /**
   * Fill in the partner's address on the page and wire the button.
   */
  static async mount() {
    const networkUrl = await HarborQuoteClient.discover();
    const base = await HarborQuoteClient.base();
    document.getElementById("harborquote-link").href = `${base}/`;
    document.getElementById("peer-network").textContent = networkUrl;
    const input = document.getElementById("peer-base");
    input.value = base;
    input.addEventListener("change", () => {
      try {
        const value = input.value.trim();
        if (value) {
          localStorage.setItem(HarborQuoteClient.OVERRIDE_KEY, new URL(value).href.replace(/\/$/, ""));
        } else {
          localStorage.removeItem(HarborQuoteClient.OVERRIDE_KEY);
        }
      } catch (error) {
        document.getElementById("freight-error").textContent = "Give the HarborQuote folder as a full http(s) URL.";
      }
      HarborQuoteClient.base().then(next => {
        document.getElementById("harborquote-link").href = `${next}/`;
      });
    });
    document.getElementById("freight-form").addEventListener("submit", HarborQuoteClient.onRequest);
  }
}

HarborQuoteClient.track();

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  HarborQuoteClient.mount().catch(error => console.error("HarborQuote link setup failed", error));
}
