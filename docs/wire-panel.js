// The Cross-Origin Wire panel: one button runs the two-origin handshake (wire.js), and the
// panel shows the flow between the origins, each call's latency and status, the JSON that
// went over the bridge's MessagePort and the sly_data boundary audit. DOM methods only.
import { App } from "./app.js";
import { DeskView, h, s } from "./desk-view.js";
import { HarborQuoteClient } from "./harborquote-client.js";
import { sameOriginAsset } from "./runtime/action-transport.js";
import { CrossOriginWire, WireAudit } from "./wire.js";

const $ = id => document.getElementById(id);

const STATUS = { ok: ["200 OK", "ok"], refused: ["Refused", "warn"], failed: ["Bridge error", "bad"], "not-shared": ["Not shared", "bad"] };

/**
 * The panel.
 */
export class WirePanel {
  static running = false;
  // {report, audit, ledger, crossed, version, at} of the last run.
  static result = null;
  static selected = "quote_voyage";
  // Characters of JSON that fit across one message pane.
  static LINE = 76;

  /**
   * Wire the buttons and name the partner in the consent line.
   */
  static async mount() {
    $("wire-run").addEventListener("click", () => WirePanel.run());
    $("wire-toggle").addEventListener("click", () => WirePanel.toggle($("wire-body").hidden));
    WirePanel.render();
    App.page.subscribe(() => WirePanel.markStale());
    const name = async () => {
      $("wire-peer").textContent = new URL(await HarborQuoteClient.base()).host;
    };
    // HarborQuoteClient saves a changed partner address in its own listener, which may
    // run after this one, so read it back on the next task.
    $("peer-base").addEventListener("change", () => setTimeout(() => name().catch(() => {}), 0));
    await name();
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
   * Run the handshake for the filing on screen and show what happened.
   */
  static async run() {
    if (WirePanel.running) {
      return;
    }
    const desk = App.page;
    const calls = CrossOriginWire.calls(desk, DeskView.currentMode(desk.getExportState()));
    WirePanel.toggle(true);
    if (!calls.ok) {
      WirePanel.result = null;
      WirePanel.render();
      WirePanel.status(`Nothing was sent: ${calls.reason}`, "bad");
      return;
    }
    WirePanel.busy(true);
    // The private values and the version, read at the moment the calls were built.
    const ledger = WireAudit.ledger(desk);
    const version = desk.version;
    try {
      const base = await HarborQuoteClient.base();
      const response = await fetch(`${base}/agent-manifest.json`);
      if (!response.ok) {
        throw new Error(`HarborQuote's manifest answered ${response.status}.`);
      }
      const manifest = await response.json();
      const report = await CrossOriginWire.run({ bridgeUrl: sameOriginAsset(base, manifest.actions.bridge), calls: calls.calls });
      const sent = report.frames.filter(frame => frame.direction === "sent").map(frame => frame.data);
      WirePanel.result = { report, ledger, audit: WireAudit.scan(sent, ledger), crossed: WireAudit.crossed(sent), version, at: new Date().toISOString().slice(11, 19) };
      WirePanel.selected = report.exchanges[0]?.name || WirePanel.selected;
      WirePanel.render();
    } catch (error) {
      WirePanel.result = null;
      WirePanel.render();
      WirePanel.status(`Could not reach HarborQuote: ${error.message}`, "bad");
    } finally {
      WirePanel.busy(false);
    }
    $("wire").scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  static busy(on) {
    WirePanel.running = on;
    $("wire-run").disabled = on;
    $("wire-run").textContent = on ? "Calling HarborQuote…" : "Run Live 2-Origin Handshake";
    if (on) {
      WirePanel.status("Calling HarborQuote across origins…", "");
    }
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
    if (stale && WirePanel.result) {
      stale.hidden = App.page.version === WirePanel.result.version;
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

  static render() {
    const body = $("wire-body");
    const result = WirePanel.result;
    if (!result) {
      WirePanel.status("", "");
      body.replaceChildren(h("p", { class: "wire-empty" }, "Run the handshake to see both calls, the exact messages and the privacy audit."));
      return;
    }
    const { report } = result;
    const [text, tone] = WirePanel.verdict(report);
    const times = report.exchanges.filter(exchange => exchange.latencyMs !== null);
    WirePanel.status(report.error ? `${text}: ${report.error}` : `${text} · ${times.length} call${times.length === 1 ? "" : "s"} to HarborQuote · captured ${result.at} UTC`, tone);
    body.replaceChildren(
      WirePanel.flow(report, text, tone),
      h("p", { class: "wire-stale", id: "wire-stale", hidden: true }, "The filing changed after this run. These are the messages sent then."),
      ...(report.exchanges.length ? [WirePanel.calls(report), WirePanel.exchange(report)] : []),
      WirePanel.audit(result),
    );
    WirePanel.markStale();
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
    const value = exchange.received.value;
    if (exchange.name === "quote_voyage") {
      const { cutoffDate, departureDate, transitDays, availableDate } = value.voyage;
      return `${value.total} freight · cutoff ${cutoffDate} · departs ${departureDate} · ${transitDays} d transit · available ${availableDate}`;
    }
    return `Of ${value.freightTotal} freight, the exporter pays ${value.incoterms.map(row => `${row.sellerPays} under ${row.incoterm}`).join(", ")}.`;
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
