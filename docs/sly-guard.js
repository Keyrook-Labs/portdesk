// PortDesk's outbound privacy guard. Every message PortDesk posts to another site's action
// bridge goes through one runtime method, ActionBridgeClient.request: the Request quote
// button, the recorded replay, the Cross-Origin Wire and the assistant's partner calls.
// Importing this module wraps that method (the official runtime/ files stay unmodified), so
// each message is rebuilt before it reaches postMessage:
//   - only "catalog" and "execute" messages, with only the protocol's own members;
//   - only the arguments on the action's public allowlist, each in its public format;
//   - no private sly_data key or value at any depth, and slyData always empty;
//   - an action with no allowlist is refused, so nothing is sent.
// No DOM here, so the Node tests run the same code.
import { CustomsEngine } from "./customs-engine.js";
import { ActionBridgeClient } from "./runtime/action-transport.js";

const GUARDED = Symbol.for("portdesk.sly-guard");
const SHIPMENT = Object.freeze(["originPort", "destinationPort", "mode", "cargoClass", "grossKg", "volumeM3", "equipment"]);
const portCode = value => typeof value === "string" && /^[A-Z]{3}(?:[A-Z]{2})?$/.test(value);
const currencyCode = value => typeof value === "string" && /^[A-Z]{3}$/.test(value);
const positiveAmount = value => Number.isFinite(value) && value > 0;
const oneOf = (...allowed) => value => allowed.includes(value);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Rebuilds outbound bridge messages from public allowlists.
 */
export class SlyGuard {
  // The private sly_data fields and the other names that mean them. Names are compared
  // without case or separators, so EXPORTER_TAX_ID and exporter-tax-id match too.
  static ALIASES = Object.freeze({
    exporterTaxId: ["exporterTaxId", "taxId", "taxCode", "tin", "exporterTin", "mst", "ein", "vatId"],
    marginFloorUsd: ["marginFloorUsd", "marginFloor", "marginFloorCents", "floorUsd", "floorBp", "marginBp", "minMargin", "minMarginBp", "minMarginPct", "margin", "grossMargin"],
    commitmentNonce: ["commitmentNonce", "nonce", "sealNonce", "taxIdNonce", "commitmentSalt", "salt"],
    unitCostCents: ["unitCostCents", "unitCosts", "unitCost", "unitCostUsd", "wholesaleCost", "wholesaleCosts", "wholesaleUnitCosts", "costCents"],
    sly_data: ["sly_data", "private_margin_check", "private_seal_ledger"],
  });

  static NAMES = new Map(Object.entries(this.ALIASES).flatMap(([field, names]) => names.map(name => [this.plain(name), field])));

  // The only arguments each partner read may receive.
  static ACTIONS = Object.freeze({
    quote_freight_shipment: SHIPMENT,
    quote_voyage: Object.freeze([...SHIPMENT, "hsCodes"]),
    compare_incoterms: SHIPMENT,
    get_carrier_lanes: Object.freeze(["originPort", "destinationPort"]),
    check_port_congestion: Object.freeze(["port"]),
    // BeaconGrid's two public directory reads (beacon.js).
    search_agent_directory: Object.freeze(["query", "limit"]),
    get_registry_state: Object.freeze([]),
    // ClearRemit needs only the currency pair and public quote figures.
    get_desk_state: Object.freeze([]),
    get_midmarket_rate: Object.freeze(["from", "to"]),
    audit_transfer_quote: Object.freeze(["from", "to", "sendAmount", "receiveAmount", "statedFee"]),
    // TariffBeacon shares schedule and origin lookups. No ruling requests.
    get_schedule_state: Object.freeze([]),
    lookup_hs_schedule: Object.freeze(["hs6", "importMarket"]),
    check_fta_rule: Object.freeze(["hs6", "corridorId"]),
  });

  // The public form of each argument, based on the partners' bridge input schemas.
  static FORMATS = Object.freeze({
    originPort: portCode,
    destinationPort: portCode,
    port: portCode,
    mode: oneOf("OCEAN", "LCL", "AIR"),
    cargoClass: oneOf("general", "dangerous", "chilled", "frozen"),
    equipment: oneOf("auto", "20GP", "40HC", "40RF"),
    grossKg: value => Number.isInteger(value) && value >= 1 && value <= 500000,
    volumeM3: value => typeof value === "number" && value >= 0.01 && value <= 2000,
    hsCodes: value => Array.isArray(value) && value.length <= 12 && value.every(code => typeof code === "string" && /^\d{4}\.?\d{2}$/.test(code)),
    query: value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9 .-]{0,59}$/.test(value),
    limit: value => Number.isInteger(value) && value >= 1 && value <= 25,
    from: currencyCode,
    to: currencyCode,
    sendAmount: positiveAmount,
    receiveAmount: positiveAmount,
    statedFee: value => Number.isFinite(value) && value >= 0,
    hs6: value => typeof value === "string" && /^\d{4}\.\d{2}$/.test(value),
    importMarket: oneOf("US", "EU", "GB"),
    corridorId: oneOf("MX-US-USMCA", "GB-EU-TCA", "JP-GB-CPTPP", "QA-EU-MFN"),
  });

  // These arguments hold weights, volumes, HS codes and result counts, never money, so an
  // amount that happens to equal one of them is not a leak.
  static NOT_MONEY = new Set(["grossKg", "volumeM3", "hsCodes", "limit"]);

  // The desk whose private values are searched for. app.js sets it.
  static desk = null;

  /**
   * :param desk: A ClearanceDesk whose vault values and seal nonce must never leave.
   */
  static protect(desk) {
    SlyGuard.desk = desk;
  }

  static plain(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  /**
   * :return: The private field a member name stands for, or null.
   */
  static privateName(name) {
    return SlyGuard.NAMES.get(SlyGuard.plain(name)) || null;
  }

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
   * :return: The private field whose value a string or number gives away, or null.
   */
  static privateValue(value, ledger, field = null) {
    for (const secret of ledger) {
      if (secret.money && SlyGuard.NOT_MONEY.has(field)) {
        continue;
      }
      const hit = typeof value === "number"
        ? secret.numbers.includes(value)
        : typeof value === "string" && secret.strings.some(text => (secret.money ? SlyGuard.holdsAmount(value, text) : SlyGuard.holdsId(value, text)));
      if (hit) {
        return secret.key;
      }
    }
    return null;
  }

  // An amount must stand alone: "4.87" is not inside the HS code "0304.87".
  static holdsAmount(text, amount) {
    return new RegExp(`(?<![\\d.,])${amount.replaceAll(".", "\\.")}(?!\\d)`).test(text);
  }

  // An identifier is found whatever its case or separators.
  static holdsId(text, id) {
    const squash = value => value.toLowerCase().replace(/[\s._-]/g, "");
    const needle = squash(id);
    return needle.length >= 4 ? squash(text).includes(needle) : text.includes(id);
  }

  // A member name as a report may show it: hidden when the name itself holds a private value.
  static label(name, ledger) {
    return SlyGuard.privateValue(String(name), ledger) ? "•••" : String(name);
  }

  /**
   * Every private name or value inside a JSON value, at any depth.
   *
   * :return: [{path, field, reason}].
   */
  static privateIn(value, ledger, path, field = null, found = []) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => SlyGuard.privateIn(item, ledger, `${path}[${index}]`, field, found));
    } else if (isRecord(value)) {
      for (const [name, child] of Object.entries(value)) {
        const named = SlyGuard.privateName(name);
        const hidden = named || SlyGuard.privateValue(name, ledger);
        if (hidden) {
          found.push({ path: `${path}.${SlyGuard.label(name, ledger)}`, field: hidden, reason: named ? "private key" : "private value" });
        } else {
          SlyGuard.privateIn(child, ledger, `${path}.${name}`, name, found);
        }
      }
    } else {
      const hidden = SlyGuard.privateValue(value, ledger, field);
      if (hidden) {
        found.push({ path, field: hidden, reason: "private value" });
      }
    }
    return found;
  }

  // Record a removed member: the private names and values it held, or else why it went.
  static remove(stripped, parent, name, value, ledger, reason) {
    const path = `${parent}.${SlyGuard.label(name, ledger)}`;
    const named = SlyGuard.privateName(name);
    const hidden = named || SlyGuard.privateValue(name, ledger);
    if (hidden) {
      stripped.push({ path, field: hidden, reason: named ? "private key" : "private value" });
      return;
    }
    const inside = SlyGuard.privateIn(value, ledger, path, name);
    stripped.push(...(inside.length ? inside : [{ path, field: null, reason }]));
  }

  /**
   * Rebuild an action's arguments from its allowlist. Deterministic: the result depends
   * only on the three parameters.
   *
   * :param action: The partner action's name.
   * :param args: The arguments as the caller gave them.
   * :param ledger: SlyGuard.ledger(desk), or [] to check names and formats only.
   * :return: {args, stripped: [{path, field, reason}]}; field is the private field a
   *   removed member carried, or null when it was only not public.
   * :raises Error: When the action has no allowlist.
   */
  static sanitize(action, args, ledger = []) {
    if (typeof action !== "string" || !Object.hasOwn(SlyGuard.ACTIONS, action)) {
      throw new Error(`sly-guard: ${SlyGuard.label(action, ledger)} has no public allowlist, so nothing was sent.`);
    }
    // Check what serialization will produce, toJSON and all.
    const input = JSON.parse(JSON.stringify(args ?? {}));
    const clean = {};
    const stripped = [];
    if (!isRecord(input)) {
      SlyGuard.remove(stripped, "message", "args", input, ledger, "not an argument object");
    }
    for (const [name, value] of Object.entries(isRecord(input) ? input : {})) {
      const listed = SlyGuard.ACTIONS[action].includes(name);
      if (listed && !SlyGuard.privateIn(value, ledger, name, name).length && SlyGuard.FORMATS[name](value)) {
        clean[name] = value;
      } else {
        SlyGuard.remove(stripped, "args", name, value, ledger, listed ? "not a public value" : "not on the allowlist");
      }
    }
    return { args: clean, stripped };
  }

  /**
   * Rebuild one bridge message before it is posted.
   *
   * :param type: "catalog" or "execute".
   * :param payload: The message without its id and type.
   * :param ledger: As for sanitize().
   * :param sequence: Makes a replacement request ID unique on its connection.
   * :return: {payload, report: {type, action, stripped, privateFields}}.
   * :raises Error: For any other message type or an unlisted action.
   */
  static frame(type, payload = {}, ledger = [], sequence = 1) {
    if (type !== "catalog" && type !== "execute") {
      throw new Error("sly-guard: only catalog and execute messages may leave, so nothing was sent.");
    }
    const execute = type === "execute";
    const checked = execute ? SlyGuard.sanitize(payload.name, payload.args, ledger) : null;
    const stripped = checked ? [...checked.stripped] : [];
    const clean = {};
    for (const [name, value] of Object.entries(payload)) {
      if (execute && name === "name") {
        clean.name = value;
      } else if (execute && name === "args") {
        clean.args = checked.args;
      } else if (execute && name === "requestId") {
        const safe = typeof value === "string" && /^[\w.:-]{1,200}$/.test(value) && !SlyGuard.privateValue(value, ledger);
        clean.requestId = safe ? value : `sly-guard:${sequence}`;
        if (!safe) {
          SlyGuard.remove(stripped, "message", name, value, ledger, "not a public value");
        }
      } else if (execute && name === "slyData") {
        // The protocol's slot for private context. PortDesk never fills it for a partner.
        clean.slyData = {};
        const held = isRecord(value) ? Object.keys(value) : value ? ["value"] : [];
        for (const key of held) {
          stripped.push({ path: `slyData.${SlyGuard.label(key, ledger)}`, field: SlyGuard.privateName(key) || "sly_data", reason: "private context" });
        }
      } else {
        SlyGuard.remove(stripped, "message", name, value, ledger, "not a protocol member");
      }
    }
    if (execute) {
      clean.args ??= checked.args;
    }
    const privateFields = [...new Set(stripped.map(item => item.field).filter(Boolean))];
    return { payload: clean, report: { type, action: execute ? payload.name : null, stripped, privateFields } };
  }

  /**
   * Route a bridge client's messages through the guard. Safe to call twice.
   *
   * :param Client: A class with a request(type, payload) method, as ActionBridgeClient.
   */
  static install(Client = ActionBridgeClient) {
    if (Object.hasOwn(Client.prototype, GUARDED)) {
      return;
    }
    const request = Client.prototype.request;
    Client.prototype.request = function guardedRequest(type, payload = {}) {
      let checked;
      try {
        checked = SlyGuard.frame(type, payload, SlyGuard.desk ? SlyGuard.ledger(SlyGuard.desk) : [], this.seq + 1);
      } catch (error) {
        return Promise.reject(error);
      }
      this.onGuard?.(checked.report);
      return request.call(this, type, checked.payload);
    };
    Object.defineProperty(Client.prototype, GUARDED, { value: true });
  }
}

SlyGuard.install();
