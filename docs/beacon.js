// The third site: BeaconGrid, an independent directory of Open Agentic Websites. After the
// visitor approves a consent card, PortDesk asks BeaconGrid's public action bridge for
// HarborQuote's listing and the directory's counts, opens HarborQuote's bridge to read
// which reads it shares, and verifies HarborQuote's publisher attestation in this browser.
// No argument carries a private value, and every message passes sly-guard.js on the way
// out and injection-guard.js on the way back.
//
// On the hosted demo BeaconGrid is published on PortDesk's own web origin
// (keyrook-labs.github.io). PortDesk then runs its bridge in a sandboxed frame, which the
// browser gives an opaque origin of its own: it cannot read PortDesk's storage, page or
// API key. No DOM beyond that frame, so the Node tests run the same code.
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { ClearanceAudit } from "./clearance-audit.js";
import { CrossOriginWire, WireAudit } from "./wire.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const originOf = url => {
  try {
    return new URL(url).origin;
  } catch (error) {
    return null;
  }
};
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const folderOf = value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
      ? url.href.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
};

/**
 * The runtime's bridge client, in a frame without allow-same-origin. Messages still go
 * through ActionBridgeClient.request, so both guards apply.
 */
export class SandboxedBridgeClient extends ActionBridgeClient {
  static SANDBOX = "allow-scripts";
  static TIMEOUT_MS = 10000;

  // A sandboxed frame announces itself from the opaque origin, which reads "null".
  expectedOrigin = "null";

  async connect() {
    if (this.port) {
      return;
    }
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Sandboxed site action bridge";
    frame.sandbox = SandboxedBridgeClient.SANDBOX;
    const ready = new Promise((resolve, reject) => {
      const receive = event => {
        if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.protocol !== CrossOriginWire.PROTOCOL || event.data?.type !== "ready") {
          return;
        }
        this.handshakeCleanup();
        const channel = new MessageChannel();
        this.port = channel.port1;
        this.port.onmessage = ({ data }) => {
          const waiting = this.pending.get(data?.id);
          if (!waiting) {
            return;
          }
          this.pending.delete(data.id);
          clearTimeout(waiting.timer);
          data.ok ? waiting.resolve(data.value) : waiting.reject(new Error(data.error));
        };
        // An opaque origin cannot be named as a target. "*" goes to the frame made here,
        // and only the port crosses.
        frame.contentWindow.postMessage({ protocol: CrossOriginWire.PROTOCOL, type: "connect" }, "*", [channel.port2]);
        resolve();
      };
      const timer = setTimeout(() => {
        this.handshakeCleanup();
        reject(new Error("Action bridge unavailable. Check its framing policy; no action was sent."));
      }, SandboxedBridgeClient.TIMEOUT_MS);
      this.handshakeCleanup = () => {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
      };
      window.addEventListener("message", receive);
    });
    this.frame = frame;
    frame.src = this.url;
    document.body.append(frame);
    try {
      await ready;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
}

/**
 * The consent card, the run and the reading of what came back.
 */
export class BeaconVerify {
  static BASE = "https://keyrook-labs.github.io/beacongrid/";
  // The desk a public directory can list. A copy on this computer calls its own local
  // HarborQuote for quotes, but the 3-site check covers this one, named on the card.
  static PUBLISHED_PEER = "https://harborquote-peer.pages.dev";
  static LOOPBACK = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);
  static LABEL = "BeaconGrid Discovery Agent";
  static LISTED_AS = "HarborQuote";
  static TIERS = Object.freeze(["reachable", "cors-missing", "unreachable", "invalid", "local-peer"]);

  /**
   * The two public reads BeaconGrid is asked for.
   */
  static calls() {
    return [
      { name: "search_agent_directory", args: { query: BeaconVerify.LISTED_AS, limit: 5 } },
      { name: "get_registry_state", args: {} },
    ];
  }

  /**
   * What the visitor is asked to approve. Contacts nobody.
   *
   * :param desk: App.page.
   * :param options: {peerBase: HarborQuote's site folder, pageOrigin, beaconBase}.
   * :return: {ok: true, kind: "beacon", beaconBase, beaconOrigin, sharesOrigin, peerBase,
   *   peerOrigin, localPeer, calls, version, kept: [{key, masked}]}; localPeer is the
   *   local address replaced by the published desk, or null.
   */
  static card(desk, { peerBase, pageOrigin, beaconBase = BeaconVerify.BASE }) {
    const beaconFolder = folderOf(beaconBase);
    const local = BeaconVerify.LOOPBACK.includes(new URL(peerBase).hostname);
    const peer = local ? BeaconVerify.PUBLISHED_PEER : folderOf(peerBase);
    if (!beaconFolder || !peer) {
      return { ok: false, reason: "The trust check requires HTTPS site addresses without credentials, queries or fragments." };
    }
    const base = `${beaconFolder}/`;
    const beaconOrigin = new URL(base).origin;
    const calls = BeaconVerify.calls().map(call => Object.freeze({ name: call.name, args: Object.freeze(call.args) }));
    return Object.freeze({
      ok: true,
      kind: "beacon",
      beaconBase: base,
      beaconOrigin,
      sharesOrigin: beaconOrigin === pageOrigin,
      peerBase: peer,
      peerOrigin: new URL(peer).origin,
      localPeer: local ? new URL(peerBase).origin : null,
      calls: Object.freeze(calls),
      version: desk.version,
      kept: WireAudit.ledger(desk).map(({ key, masked }) => ({ key, masked })),
    });
  }

  static client(url, sandboxed) {
    return sandboxed ? new SandboxedBridgeClient(url, BeaconVerify.LABEL) : new ActionBridgeClient(url, BeaconVerify.LABEL);
  }

  /**
   * HarborQuote's attestation.json, checked against its files as this browser reads them.
   */
  static publisher({ base, origin }) {
    return ClearanceAudit.sitePublisher({ base: `${base}/`, origin });
  }

  /**
   * Run what the visitor approved, or nothing at all.
   *
   * :param card: From card().
   * :param decision: "approve"; any other answer declines.
   * :param options: {resolveBridge: site folder → a promise of its bridge URL, publisher,
   *   win, now}. Tests replace publisher, win and now.
   * :return: A promise of {approved: false, messages: 0, bytes: 0} or {approved: true,
   *   harbor, publisher: {state, fingerprint, ms}, beacon}; harbor and beacon are
   *   CrossOriginWire.run reports.
   * :raises Error: When a bridge cannot be looked up or is not on the approved origin.
   */
  static async answer(card, decision, { resolveBridge, publisher = BeaconVerify.publisher, win = globalThis.window, now = () => performance.now() } = {}) {
    if (decision !== "approve") {
      return { approved: false, messages: 0, bytes: 0 };
    }
    const bridge = async (folder, origin) => {
      const url = await resolveBridge(folder);
      if (new URL(url).origin !== origin) {
        throw new Error(`A bridge is on ${new URL(url).origin}, not the ${origin} you approved, so nothing was sent.`);
      }
      return url;
    };
    const harborUrl = await bridge(card.peerBase, card.peerOrigin);
    const beaconUrl = await bridge(card.beaconBase.replace(/\/$/, ""), card.beaconOrigin);
    const harbor = await CrossOriginWire.run({ bridgeUrl: harborUrl, calls: [], win, now });
    const started = now();
    let attested;
    try {
      attested = await publisher({ base: card.peerBase, origin: card.peerOrigin });
    } catch (error) {
      attested = { state: "unchecked", fingerprint: null };
    }
    attested = { ...attested, ms: now() - started };
    const beacon = await CrossOriginWire.run({ bridgeUrl: beaconUrl, calls: card.calls, win, now, createClient: url => BeaconVerify.client(url, card.sharesOrigin) });
    return { approved: true, harbor, publisher: attested, beacon };
  }

  /**
   * Read BeaconGrid's answers as untrusted data and set them beside what this browser
   * checked itself.
   *
   * :param options: {card, harbor, publisher, beacon}.
   * :return: {entry, directory, checks: [{id, ok, text}], verified}.
   */
  static assess({ card, harbor, publisher, beacon }) {
    const reply = name => beacon.exchanges.find(exchange => exchange.name === name && exchange.status === "ok")?.received?.value;
    const search = reply("search_agent_directory");
    const state = reply("get_registry_state");
    const results = Array.isArray(search?.results) ? search.results.filter(isRecord) : [];
    const exact = results.find(result => result.name === BeaconVerify.LISTED_AS && folderOf(result.url) === card.peerBase);
    const found = exact || results.find(result => result.name === BeaconVerify.LISTED_AS);
    const entry = found && originOf(found.url)
      ? {
        name: String(found.name),
        url: String(found.url),
        listing: String(found.listing || ""),
        tier: BeaconVerify.TIERS.includes(found.snapshotTier) ? found.snapshotTier : "unknown",
        callableByPeers: found.callableByPeers === true,
        actions: (Array.isArray(found.declaredActions) ? found.declaredActions : []).filter(name => typeof name === "string"),
      }
      : null;
    const snapshot = /^\d{4}-\d{2}-\d{2}/.exec(String(state?.directory?.snapshotAt || ""));
    const directory = isRecord(state?.directory)
      ? { indexed: count(state.directory.indexed), callableByPeers: count(state.directory.callableByPeers), snapshotAt: snapshot ? snapshot[0] : null }
      : null;
    const listedElsewhere = entry && !exact ? `BeaconGrid lists HarborQuote at ${entry.url}; the approved address was ${card.peerBase}/` : null;
    const shared = harbor.shared.includes("quote_voyage");
    const reachable = entry?.tier === "reachable" && entry.callableByPeers && entry.actions.includes("quote_voyage");
    const checks = [
      { id: "bridge", ok: harbor.ok && shared, text: harbor.error ? `HarborQuote's bridge: ${harbor.error}` : harbor.ok && shared ? `HarborQuote's bridge answered from ${card.peerOrigin} and shares ${harbor.shared.length} reads with PortDesk` : "HarborQuote's quote_voyage action could not be verified" },
      { id: "attested", ok: publisher.state === "verified", text: publisher.state === "verified" ? "HarborQuote's publisher attestation verified here: ECDSA P-256 and every file digest" : `HarborQuote's publisher attestation: ${publisher.state === "absent" ? "could not be read (no attestation.json, or no CORS header)" : ClearanceAudit.PUBLISHER_STATES[publisher.state] || publisher.state}` },
      { id: "listed", ok: Boolean(beacon.ok && exact), text: beacon.ok && exact ? "BeaconGrid lists HarborQuote at the approved address" : listedElsewhere || (beacon.error ? `BeaconGrid's bridge: ${beacon.error}` : "BeaconGrid's listing for this address could not be verified") },
      { id: "reachable", ok: Boolean(reachable && directory?.snapshotAt), text: entry ? `BeaconGrid's snapshot${directory?.snapshotAt ? ` of ${directory.snapshotAt}` : ""}: ${entry.tier}${reachable ? " · quote_voyage callable by other sites" : " · quote_voyage unavailable in this snapshot"}` : "No directory snapshot for it" },
    ];
    return { entry, exact: Boolean(exact), directory, checks, verified: checks.every(check => check.ok) };
  }
}
