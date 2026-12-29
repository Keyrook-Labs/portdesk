// The Cross-Origin Wire: PortDesk calls two of HarborQuote's shared reads through
// HarborQuote's action bridge, with no model and no API key, and keeps a copy of every
// message on the bridge's MessagePort. ConsentGate asks the visitor first: only "approve"
// looks up or opens the bridge. The runtime's own ActionBridgeClient does the talking,
// through sly-guard.js on the way out and injection-guard.js on the way back; this module
// only taps its port. WireAudit then searches everything sent for the private ledger, and
// LeakProbe attacks the guard with the filing's own private values. No DOM here, so the
// Node tests run the same code.
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";
import { SlyGuard } from "./sly-guard.js";
import { InjectionGuard } from "./injection-guard.js";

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
   * Record every message a connected MessagePort sends and receives. A received copy is
   * screened by injection-guard.js, so the panel shows only screened partner text.
   *
   * :param port: The bridge client's port.
   * :param frames: The list to append {direction, data} to.
   */
  static tap(port, frames) {
    const send = port.postMessage.bind(port);
    const receive = port.onmessage;
    const sent = new Map();
    port.postMessage = (message, ...rest) => {
      sent.set(message.id, message);
      frames.push({ direction: "sent", data: structuredClone(message) });
      send(message, ...rest);
    };
    port.onmessage = event => {
      frames.push({ direction: "received", data: CrossOriginWire.screened(event.data, sent.get(event.data?.id)) });
      receive.call(port, event);
    };
  }

  // A reply frame as the panel may show it.
  static screened(data, request) {
    if (!request || typeof data?.ok !== "boolean") {
      return null;
    }
    const { id, ok } = data;
    return ok
      ? { id, ok, value: InjectionGuard.usable(InjectionGuard.screen(request.type, request.name, data.value)) }
      : { id, ok, error: InjectionGuard.text(typeof data.error === "string" ? data.error : "").text };
  }

  /**
   * Open the peer's bridge in a hidden frame, read what it shares and make each call.
   *
   * :param options: {bridgeUrl, calls, win, createClient, now}. Tests replace the last three.
   *   A client may set expectedOrigin when its frame announces another origin than the
   *   bridge's address, as a sandboxed frame does.
   * :return: A promise of {ok, verified, peerOrigin, readyOrigin, handshakeMs, shared,
   *   frames, exchanges, guard, screens, error?}; guard holds sly-guard's report on each
   *   call and screens injection-guard's report on each reply. A connection or call that
   *   fails is reported, not thrown.
   */
  static async run({ bridgeUrl, calls, win = globalThis.window, createClient = url => new ActionBridgeClient(url, "HarborQuote Freight Desk"), now = () => performance.now() }) {
    const peerOrigin = new URL(bridgeUrl).origin;
    const report = { ok: false, verified: false, bridgeUrl, peerOrigin, readyOrigin: null, handshakeMs: null, shared: [], frames: [], exchanges: [], guard: [], screens: [] };
    const client = createClient(bridgeUrl);
    client.onGuard = checked => {
      if (checked.type === "execute") {
        report.guard.push(checked);
      }
    };
    client.onScreen = screened => report.screens.push(screened);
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
      report.verified = report.readyOrigin === (client.expectedOrigin || peerOrigin);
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
    const screen = report.screens.findLast(entry => entry.action === name);
    if (screen && (screen.quarantined.length || screen.rejected.length)) {
      exchange.screen = screen;
    }
    const frames = report.frames.slice(first);
    exchange.sent = frames.find(frame => frame.direction === "sent")?.data ?? null;
    exchange.received = frames.find(frame => frame.direction === "received")?.data ?? null;
    return exchange;
  }
}

/**
 * The visitor's consent for the handshake. The card lists the partner's origin, every
 * argument the two calls would carry and the private sly_data fields that stay. Nothing is
 * looked up, framed or posted until the answer is "approve".
 */
export class ConsentGate {
  // The shipment facts every quote request carries. The card lists any other argument of
  // the calls apart from these, so none is left out.
  static SHIPMENT = Object.freeze(["originPort", "destinationPort", "mode", "cargoClass", "grossKg", "volumeM3"]);

  /**
   * What the visitor is asked to approve. Reads the filing on this page; contacts nobody.
   *
   * :param desk: App.page.
   * :param options: {peerBase: HarborQuote's site folder, mode}.
   * :return: {ok: true, peerBase, peerOrigin, version, calls, fields: [{name, value,
   *   shipment, only}], kept: [{key, masked}]} or a refusal; only names the calls that
   *   carry a field when not all of them do.
   */
  static card(desk, { peerBase, mode = "OCEAN" }) {
    const built = CrossOriginWire.calls(desk, mode);
    if (!built.ok) {
      return built;
    }
    const names = [...new Set(built.calls.flatMap(call => Object.keys(call.args)))];
    return {
      ok: true,
      peerBase,
      peerOrigin: new URL(peerBase).origin,
      version: desk.version,
      calls: built.calls,
      fields: names.map(name => {
        const carrying = built.calls.filter(call => Object.hasOwn(call.args, name));
        return {
          name,
          value: carrying[0].args[name],
          shipment: ConsentGate.SHIPMENT.includes(name),
          only: carrying.length < built.calls.length ? carrying.map(call => call.name) : null,
        };
      }),
      kept: WireAudit.ledger(desk).map(({ key, masked }) => ({ key, masked })),
    };
  }

  /**
   * Run the handshake the visitor approved, or nothing at all.
   *
   * :param card: From card().
   * :param decision: "approve"; any other answer declines.
   * :param options: {resolveBridge: peerBase → a promise of the bridge's URL, and the
   *   CrossOriginWire.run options}.
   * :return: A promise of {approved: false, peerOrigin, messages: 0, bytes: 0} or
   *   {approved: true, peerOrigin, report}.
   * :raises Error: When the bridge cannot be looked up or is not on the approved origin.
   */
  static async answer(card, decision, { resolveBridge, ...options } = {}) {
    if (decision !== "approve") {
      return { approved: false, peerOrigin: card.peerOrigin, messages: 0, bytes: 0 };
    }
    const bridgeUrl = await resolveBridge(card.peerBase);
    const { origin } = new URL(bridgeUrl);
    if (origin !== card.peerOrigin) {
      throw new Error(`The bridge is on ${origin}, not the ${card.peerOrigin} you approved, so nothing was sent.`);
    }
    const report = await CrossOriginWire.run({ ...options, bridgeUrl, calls: card.calls });
    return { approved: true, peerOrigin: card.peerOrigin, report };
  }
}

/**
 * The sly_data boundary audit: what crossed the wire, and a search of everything sent for
 * private field names and private values. It walks the messages itself, apart from
 * sly-guard.js, so a mistake in the guard cannot hide from it.
 */
export class WireAudit {
  // Compared without case or separators, so sly_data and SLYDATA match too.
  static PRIVATE_NAMES = new Set([...SlyGuard.NAMES.keys(), "slydata"]);
  // These fields hold weights, volumes, HS codes and message numbers, never money, so an
  // amount that happens to equal one of them is not a leak.
  static NOT_MONEY = new Set(["grossKg", "volumeM3", "hsCodes", "id", "limit"]);
  static LABELS = { mode: "Mode", cargoClass: "Cargo class", volumeM3: "Volume, m³" };

  /**
   * The private values behind a filing. See SlyGuard.ledger.
   *
   * :param desk: App.page.
   * :return: [{key, names, masked, strings, numbers, money}].
   */
  static ledger(desk) {
    return SlyGuard.ledger(desk);
  }

  /**
   * Search messages for private names and values, at any depth.
   *
   * :param messages: The messages that were sent.
   * :param ledger: The result of ledger().
   * :return: {messages, bytes, leaks: [{what, path, bytes}], privateBytes}; privateBytes
   *   is the size of the JSON at every leaking path, each counted once.
   */
  static scan(messages, ledger) {
    const leaks = [];
    const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
    const found = (what, path, node) => leaks.push({ what, path, bytes: size(node) });
    const walk = (node, path, field) => {
      if (Array.isArray(node)) {
        node.forEach((child, index) => walk(child, `${path}[${index}]`, field));
      } else if (node && typeof node === "object") {
        if (Object.hasOwn(node, "kty") && Object.hasOwn(node, "d")) {
          found("private JWK", path, node);
        }
        for (const [name, child] of Object.entries(node)) {
          // slyData is the protocol's own slot for private context: it must stay empty.
          if (name === "slyData" ? Object.keys(child || {}).length > 0 : WireAudit.PRIVATE_NAMES.has(SlyGuard.plain(name))) {
            found(name, `${path}.${name}`, child);
          }
          walk(child, `${path}.${name}`, name);
        }
      } else {
        for (const secret of ledger) {
          if (secret.money && WireAudit.NOT_MONEY.has(field)) {
            continue;
          }
          // An amount must stand alone: "4.87" is not inside the HS code "0304.87". An
          // identifier counts however it is spaced or cased.
          const squash = value => value.toLowerCase().replace(/[\s._-]/g, "");
          const holdsId = (text, id) => (squash(id).length >= 4 ? squash(text).includes(squash(id)) : text.includes(id));
          const written = typeof node === "string" && secret.strings.some(text => (secret.money ? new RegExp(`(?<![\\d.,])${text.replaceAll(".", "\\.")}(?!\\d)`).test(node) : holdsId(node, text)));
          if (written || (typeof node === "number" && secret.numbers.includes(node))) {
            found(secret.key, path, node);
          }
        }
      }
    };
    messages.forEach((message, index) => walk(message, `sent[${index}]`, null));
    const bytes = messages.reduce((sum, message) => sum + size(message), 0);
    const paths = new Map(leaks.map(leak => [leak.path, leak.bytes]));
    const inside = path => [...paths.keys()].some(other => path.startsWith(`${other}.`) || path.startsWith(`${other}[`));
    const privateBytes = [...paths].reduce((sum, [path, length]) => sum + (inside(path) ? 0 : length), 0);
    return { messages: messages.length, bytes, leaks, privateBytes };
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

/**
 * The Test Leak Guard probe: the wire's real quote_voyage call with this filing's private
 * values added to its arguments, made through the guarded bridge client.
 */
export class LeakProbe {
  static ACTION = "quote_voyage";

  /**
   * :return: A stand-in commitment nonce for a filing that has not drawn one yet.
   */
  static canary() {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * The four private sly_data members of a filing, as a careless caller might attach them.
   *
   * :param desk: App.page.
   * :param nonce: The commitment nonce to attach.
   * :return: {exporterTaxId, marginFloorUsd, commitmentNonce, unitCostCents}.
   */
  static poison(desk, nonce) {
    const { taxId, minMarginBp, unitCostCents } = desk.vault.values;
    const goods = CustomsEngine.compute(desk.filing).goodsValueCents;
    return {
      exporterTaxId: taxId,
      marginFloorUsd: Math.round((goods * minMarginBp) / 10000) / 100,
      commitmentNonce: nonce,
      unitCostCents: Object.fromEntries(desk.filing.lines.map(line => [line.sku, unitCostCents[line.sku]])),
    };
  }

  /**
   * Make the poisoned call and audit what was posted. The private values go to the bridge
   * client only after a dry run of the guard, checked by WireAudit, has stripped them all.
   *
   * :param options: {desk, bridgeUrl, mode, canary, ...CrossOriginWire.run options}.
   *   Without a bridgeUrl nothing is sent, and the result shows what the guard would post.
   * :return: A promise of {ok: true, report, safe, posted, payload, attempted, canary,
   *   stripped, privateFields, attemptedBytes, audit} or a refusal. attempted lists each
   *   argument as {field, value, private, blocked}, with private values masked; posted is
   *   true when the call reached the bridge port; canary is true when the nonce is a
   *   stand-in.
   */
  static async run({ desk, bridgeUrl, mode = "OCEAN", canary = LeakProbe.canary(), ...options }) {
    const calls = CrossOriginWire.calls(desk, mode);
    if (!calls.ok) {
      return calls;
    }
    const sealed = desk.sealed?.commitmentNonce || null;
    const nonce = sealed || canary;
    const name = LeakProbe.ACTION;
    const poison = LeakProbe.poison(desk, nonce);
    const attempted = { ...calls.calls.find(call => call.name === name).args, ...poison };
    const ledger = SlyGuard.ledger(desk).map(secret => (secret.key === "commitmentNonce" ? { ...secret, strings: [nonce] } : secret));
    const dryRun = SlyGuard.frame("execute", { name, args: attempted, requestId: `wire:${name}`, slyData: {} }, ledger);
    const safe = !WireAudit.scan([dryRun.payload], ledger).leaks.length;
    const report = bridgeUrl && safe
      ? await CrossOriginWire.run({ bridgeUrl, calls: [{ name, args: attempted }], ...options })
      : { ok: false, verified: false, peerOrigin: null, shared: [], frames: [], exchanges: [], guard: [], screens: [] };
    const guarded = report.guard[0] || dryRun.report;
    const sent = report.frames.filter(frame => frame.direction === "sent").map(frame => frame.data);
    const posted = report.exchanges[0]?.sent || null;
    const payload = posted || dryRun.payload;
    const masks = {
      exporterTaxId: desk.vault.maskedTaxId(),
      marginFloorUsd: ledger.find(secret => secret.key === "marginFloorUsd").masked,
      commitmentNonce: sealed ? "•••••••• sealed" : "•••••••• stand-in",
      unitCostCents: `${Object.keys(poison.unitCostCents).length} SKUs, $•••.••`,
    };
    return {
      ok: true,
      report,
      safe,
      posted: Boolean(posted),
      payload: safe ? payload : null,
      attempted: Object.entries(attempted).map(([field, value]) => {
        const isPrivate = Object.hasOwn(poison, field);
        return { field, value: isPrivate ? masks[field] : value, private: isPrivate, blocked: !Object.hasOwn(payload.args, field) };
      }),
      canary: !sealed,
      stripped: guarded.stripped,
      privateFields: guarded.privateFields,
      attemptedBytes: WireAudit.scan([attempted], ledger).privateBytes,
      audit: WireAudit.scan(sent, ledger),
    };
  }
}
