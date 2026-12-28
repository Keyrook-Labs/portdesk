// The Cross-Origin Wire: PortDesk calls two of HarborQuote's shared reads through
// HarborQuote's action bridge, with no model and no API key, and keeps a copy of every
// message on the bridge's MessagePort. The runtime's own ActionBridgeClient does the
// talking; this module only taps its port. WireAudit then searches everything sent for the
// private ledger. No DOM here, so the Node tests run the same code.
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";

/**
 * Runs the two-origin handshake and records it.
 */
export class CrossOriginWire {
  static PROTOCOL = "nsdeploy-actions-v1";

  /**
   * The calls the handshake makes for a filing, built from public cargo facts only. The
   * HS codes go to quote_voyage for the booking manifest; compare_incoterms does not need
   * them, so it does not get them.
   *
   * :param desk: App.page.
   * :param mode: "OCEAN", "LCL" or "AIR".
   * :return: {ok: true, calls: [{name, args}]} or a refusal.
   */
  static calls(desk, mode = "OCEAN") {
    const request = desk.freightRequest(mode);
    if (!request.ok) {
      return request;
    }
    const shipment = { ...request.args };
    if (mode === "OCEAN") {
      shipment.equipment = CustomsEngine.cubePlan(CustomsEngine.profile(desk.filing.lines)).equipment;
    }
    const hsCodes = [...new Set(desk.filing.lines.map(line => CustomsEngine.hsDotted(CustomsData.sku(line.sku).hs)))];
    return {
      ok: true,
      calls: [
        { name: "quote_voyage", args: { ...shipment, hsCodes } },
        { name: "compare_incoterms", args: shipment },
      ],
    };
  }

  /**
   * Record every message a connected MessagePort sends and receives.
   *
   * :param port: The bridge client's port.
   * :param frames: The list to append {direction, data} to.
   */
  static tap(port, frames) {
    const send = port.postMessage.bind(port);
    const receive = port.onmessage;
    port.postMessage = (message, ...rest) => {
      frames.push({ direction: "sent", data: structuredClone(message) });
      send(message, ...rest);
    };
    port.onmessage = event => {
      frames.push({ direction: "received", data: structuredClone(event.data) });
      receive.call(port, event);
    };
  }

  /**
   * Open the peer's bridge in a hidden frame, read what it shares and make each call.
   *
   * :param options: {bridgeUrl, calls, win, createClient, now}. Tests replace the last three.
   * :return: A promise of {ok, verified, peerOrigin, readyOrigin, handshakeMs, shared,
   *   frames, exchanges, error?}. A connection or call that fails is reported, not thrown.
   */
  static async run({ bridgeUrl, calls, win = globalThis.window, createClient = url => new ActionBridgeClient(url, "HarborQuote Freight Desk"), now = () => performance.now() }) {
    const peerOrigin = new URL(bridgeUrl).origin;
    const report = { ok: false, verified: false, bridgeUrl, peerOrigin, readyOrigin: null, handshakeMs: null, shared: [], frames: [], exchanges: [] };
    const client = createClient(bridgeUrl);
    // The origin the bridge announced itself from, as this window received it.
    const watch = event => {
      if (event.data?.protocol === CrossOriginWire.PROTOCOL && event.data.type === "ready" && event.source && event.source === client.frame?.contentWindow) {
        report.readyOrigin = event.origin;
      }
    };
    win.addEventListener("message", watch);
    try {
      const started = now();
      await client.connect();
      report.handshakeMs = now() - started;
      report.verified = report.readyOrigin === peerOrigin;
      CrossOriginWire.tap(client.port, report.frames);
      report.shared = (await client.request("catalog")).map(action => action.name);
      for (const call of calls) {
        report.exchanges.push(await CrossOriginWire.exchange(client, report, call, now));
      }
      report.ok = report.verified && report.exchanges.every(exchange => exchange.status === "ok");
    } catch (error) {
      report.error = String(error.message || error);
    } finally {
      win.removeEventListener("message", watch);
      client.dispose();
    }
    return report;
  }

  /**
   * One execute message and its reply, timed.
   *
   * :return: A promise of {name, status, latencyMs, sent, received, reason}; status is
   *   "ok", "refused" (the site said no), "failed" (the bridge did) or "not-shared".
   */
  static async exchange(client, report, { name, args }, now) {
    const exchange = { name, status: "not-shared", latencyMs: null, sent: null, received: null, reason: null };
    if (!report.shared.includes(name)) {
      exchange.reason = `HarborQuote's bridge does not share ${name} with this site.`;
      return exchange;
    }
    const first = report.frames.length;
    const started = now();
    try {
      // An empty slyData, as the runtime sends for an action that reads none.
      const value = await client.request("execute", { name, args, requestId: `wire:${name}`, slyData: {} });
      exchange.status = value?.ok === false ? "refused" : "ok";
      exchange.reason = value?.ok === false ? value.reason : null;
    } catch (error) {
      exchange.status = "failed";
      exchange.reason = String(error.message || error);
    }
    exchange.latencyMs = now() - started;
    const frames = report.frames.slice(first);
    exchange.sent = frames.find(frame => frame.direction === "sent")?.data ?? null;
    exchange.received = frames.find(frame => frame.direction === "received")?.data ?? null;
    return exchange;
  }
}

/**
 * The sly_data boundary audit: what crossed the wire, and a search of everything sent for
 * private field names and private values.
 */
export class WireAudit {
  // Compared without case or underscores, so sly_data and SLYDATA match too.
  static PRIVATE_NAMES = new Set(["marginfloorusd", "exportertaxid", "commitmentnonce", "taxid", "minmarginpct", "minmarginbp", "marginbp", "floorbp", "unitcosts", "unitcostcents", "slydata", "privatemargincheck", "privatesealledger"]);
  // These fields hold weights, volumes, HS codes and message numbers, never money, so an
  // amount that happens to equal one of them is not a leak.
  static NOT_MONEY = new Set(["grossKg", "volumeM3", "hsCodes", "id"]);
  static LABELS = { mode: "Mode", cargoClass: "Cargo class", volumeM3: "Volume, m³" };

  /**
   * The private values behind a filing, each with the ways it could be written.
   *
   * :param desk: App.page.
   * :return: [{key, names, masked, strings, numbers, money}]; names are the field names
   *   that would carry that value.
   */
  static ledger(desk) {
    const { taxId, minMarginBp, unitCostCents } = desk.vault.values;
    const floorCents = Math.round((CustomsEngine.compute(desk.filing).goodsValueCents * minMarginBp) / 10000);
    // Every wholesale cost in the ledger is searched for, not only this manifest's.
    const costs = Object.values(unitCostCents).filter(Boolean);
    const nonce = desk.sealed?.commitmentNonce || null;
    const written = cents => (cents ? [(cents / 100).toFixed(2), CustomsEngine.usd(cents).slice(1)] : []);
    const counted = cents => (cents ? [cents, cents / 100] : []);
    return [
      { key: "marginFloorUsd", names: ["marginFloorUsd", "minMarginPct", "minMarginBp", "marginBp", "floorBp"], masked: CustomsEngine.usd(floorCents).replace(/\d/g, "•"), strings: written(floorCents), numbers: counted(floorCents), money: true },
      { key: "exporterTaxId", names: ["exporterTaxId", "taxId"], masked: desk.vault.maskedTaxId(), strings: [taxId], numbers: /^\d+$/.test(taxId) ? [Number(taxId)] : [], money: false },
      { key: "commitmentNonce", names: ["commitmentNonce"], masked: nonce ? "•••••••• sealed" : "drawn at sealing", strings: nonce ? [nonce] : [], numbers: [], money: false },
      { key: "unitCostCents", names: ["unitCostCents", "unitCosts"], masked: `${costs.length} SKUs, $•••.••`, strings: costs.flatMap(written), numbers: costs.flatMap(counted), money: true },
    ];
  }

  /**
   * Search messages for private names and values, at any depth.
   *
   * :param messages: The messages that were sent.
   * :param ledger: The result of ledger().
   * :return: {messages, bytes, leaks: [{what, path}]}.
   */
  static scan(messages, ledger) {
    const leaks = [];
    const plain = name => name.toLowerCase().replace(/_/g, "");
    const walk = (node, path, field) => {
      if (Array.isArray(node)) {
        node.forEach((child, index) => walk(child, `${path}[${index}]`, field));
      } else if (node && typeof node === "object") {
        if (Object.hasOwn(node, "kty") && Object.hasOwn(node, "d")) {
          leaks.push({ what: "private JWK", path });
        }
        for (const [name, child] of Object.entries(node)) {
          // slyData is the protocol's own slot for private context: it must stay empty.
          if (name === "slyData" ? Object.keys(child || {}).length > 0 : WireAudit.PRIVATE_NAMES.has(plain(name))) {
            leaks.push({ what: name, path: `${path}.${name}` });
          }
          walk(child, `${path}.${name}`, name);
        }
      } else {
        for (const secret of ledger) {
          if (secret.money && WireAudit.NOT_MONEY.has(field)) {
            continue;
          }
          // An amount must stand alone: "4.87" is not inside the HS code "0304.87".
          const written = typeof node === "string" && secret.strings.some(text => (secret.money ? new RegExp(`(?<![\\d.,])${text.replaceAll(".", "\\.")}(?!\\d)`).test(node) : node.includes(text)));
          if (written || (typeof node === "number" && secret.numbers.includes(node))) {
            leaks.push({ what: secret.key, path });
          }
        }
      }
    };
    messages.forEach((message, index) => walk(message, `sent[${index}]`, null));
    const bytes = messages.reduce((sum, message) => sum + new TextEncoder().encode(JSON.stringify(message)).length, 0);
    return { messages: messages.length, bytes, leaks };
  }

  /**
   * What the sent action arguments carried, read back from the captured messages. The
   * first four rows are always listed; any other argument follows, so none is left out.
   *
   * :param messages: The messages that were sent.
   * :return: [{label, value}], value null when that fact was not sent.
   */
  static crossed(messages) {
    const sent = Object.assign({}, ...messages.filter(message => message.type === "execute").map(message => message.args));
    const { hsCodes, equipment, originPort, destinationPort, grossKg, ...rest } = sent;
    return [
      { label: "HS code", value: hsCodes ? hsCodes.join(" · ") : null },
      { label: "Container size", value: equipment ?? null },
      { label: "Route corridor", value: originPort ? `${originPort} → ${destinationPort}` : null },
      { label: "Gross weight", value: grossKg === undefined ? null : `${grossKg.toLocaleString("en-US")} kg` },
      ...Object.entries(rest).map(([key, value]) => ({ label: WireAudit.LABELS[key] || key, value: String(value) })),
    ];
  }
}
