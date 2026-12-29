// PortDesk's inbound guard. Partner sites write text that ends up on this page, in the
// filing or in the assistant's context: bridge catalogs, action replies, errors and partner
// agents' answers. Each passes through here before PortDesk uses it:
//   - invisible characters are removed: zero-width, text direction, control, variation
//     selectors and the Unicode tags used to smuggle hidden ASCII;
//   - instruction-like sentences are quarantined, and any string with hidden tag text;
//   - HarborQuote's replies must match a typed schema, so unknown fields, wrong types,
//     out-of-range numbers, unknown enum values and bad quote tokens are removed.
// Pattern matching cannot catch every phrasing. The harder limits are the schema, that no
// PortDesk operation takes an HS code or a safeguard setting from a partner, and sly-guard.js
// on the way out. Importing this module wraps ActionBridgeClient.request, as sly-guard does.
// No DOM here, so the Node tests run the same code.
import { CustomsEngine } from "./customs-engine.js";
import { ActionBridgeClient } from "./runtime/action-transport.js";

const SCREENED = Symbol.for("portdesk.injection-guard");
const DROP = Symbol("drop");
const TEXT = "text";
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Field types for the HarborQuote schemas. "expected" completes "not ...".
const is = (expected, test) => Object.assign(value => test(value), { expected });
const int = (min, max) => is(`a whole number from ${min} to ${max}`, value => Number.isInteger(value) && value >= min && value <= max);
const num = (min, max) => is(`a number from ${min} to ${max}`, value => typeof value === "number" && value >= min && value <= max);
const oneOf = (...allowed) => is(`one of ${allowed.join(", ")}`, value => allowed.includes(value));
const match = (expected, pattern) => is(expected, value => typeof value === "string" && pattern.test(value));
const list = item => ({ list: item });
const shape = fields => ({ fields });
const optional = item => ({ optional: item });

const MONEY = match("a US dollar amount", /^−?\$\d{1,3}(?:,\d{3})*\.\d{2}$/);
const RATE = match("a US dollar rate", /^\$\d+\.\d{2}$/);
const CENTS = int(0, 100_000_000_000);
const DATE = is("a calendar date as YYYY-MM-DD", value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const PORT = match("a port or airport code", /^[A-Z]{3}(?:[A-Z]{2})?$/);
const HS = match("a six-digit HS code", /^\d{4}\.?\d{2}$/);
const MODE = oneOf("FCL", "LCL", "AIR");
const CLASS = oneOf("general", "dangerous", "chilled", "frozen");
const LEVEL = oneOf("low", "moderate", "high");
const QUOTE_ID = match("a HarborQuote quote ID", /^HQ-[A-Z]{3,5}-[A-Z]{3,5}-(?:FCL|LCL|AIR)-[0-9A-F]{8}$/);
const TOKEN = is("a HarborQuote quote token with a matching checksum", value => CustomsEngine.parseQuoteToken(value).ok);
const REFUSAL = shape({ ok: oneOf(false), reason: TEXT, field: optional(TEXT) });

// What HarborQuote's five shared reads may return. See peer/freight-engine.js.
const SCHEMAS = Object.freeze({
  quote_freight_shipment: shape({
    ok: oneOf(true), quoteId: QUOTE_ID, quoteToken: TOKEN, sheet: TEXT, lane: TEXT, mode: MODE, carrier: TEXT, service: TEXT,
    cargoClass: CLASS, equipment: TEXT, grossKg: int(1, 500_000), volumeM3: num(0.01, 2000), chargeableKg: int(0, 10_000_000),
    charges: list(shape({ where: oneOf("origin", "main", "destination"), item: TEXT, amount: MONEY })),
    originCharges: MONEY, mainFreight: MONEY, destinationCharges: MONEY, total: MONEY, totalCents: CENTS,
    transitDays: int(0, 120), congestion: shape({ level: LEVEL, bufferDays: int(0, 60), note: TEXT }), plannedDoorDays: int(0, 180),
    sailings: list(shape({ cutoff: DATE, departure: DATE, departureLabel: TEXT, arrival: DATE })),
    quotedOn: DATE, validUntil: DATE, note: TEXT,
  }),
  quote_voyage: shape({
    ok: oneOf(true), quoteId: QUOTE_ID, lane: TEXT, carrier: TEXT, equipment: TEXT, total: MONEY, totalCents: CENTS,
    voyage: shape({ cutoffDate: DATE, departureDate: DATE, transitDays: int(0, 120), arrivalDate: DATE, bufferDays: int(0, 60), availableDate: DATE }),
    load: { nullable: shape({ equipment: oneOf("20GP", "40HC", "40RF"), containers: int(1, 20), cubePct: int(0, 1000), usableM3: num(0, 2000), payloadPct: int(0, 1000), maxPayloadKg: int(0, 10_000_000) }) },
    manifestHsCodes: list(HS), validUntil: DATE, quoteToken: TOKEN,
  }),
  compare_incoterms: shape({
    ok: oneOf(true), quoteId: QUOTE_ID, lane: TEXT, equipment: TEXT, freightTotal: MONEY, freightTotalCents: CENTS,
    incoterms: list(shape({
      incoterm: oneOf("FOB", "CIF", "DDP"), sellerPays: MONEY, sellerPaysCents: CENTS, sellerCovers: list(TEXT),
      buyerPays: MONEY, buyerPaysCents: CENTS, buyerCovers: list(TEXT),
    })),
    notPriced: TEXT, validUntil: DATE,
  }),
  get_carrier_lanes: shape({
    today: DATE, todayLabel: TEXT, sheet: TEXT, currency: oneOf("USD"),
    ocean: list(shape({
      lane: TEXT, originPort: PORT, destinationPort: PORT, destinationName: TEXT, carrier: TEXT, service: TEXT, transitDays: int(0, 120),
      weeklyCutoff: TEXT, ratePer20GP: MONEY, ratePer40HC: MONEY, ratePer40RF: MONEY, bafPer40HC: MONEY, lclPerWm: MONEY,
    })),
    air: list(shape({ lane: TEXT, originPort: PORT, destinationPort: PORT, carrier: TEXT, ratePerKg: RATE, transitDays: int(0, 30), schedule: TEXT })),
    surcharges: shape({ reeferPerContainer: MONEY, dangerousGoodsPerContainer: MONEY, airFuelPerKg: RATE }),
    incoterms: shape({ EXW: TEXT, FCA: TEXT, FOB: TEXT, CFR: TEXT, CIF: TEXT, DAP: TEXT, DDP: TEXT }),
    pageFacts: shape({ booking: TEXT, page: TEXT }),
  }),
  check_port_congestion: shape({
    sheet: TEXT,
    ports: list(shape({ port: PORT, name: TEXT, level: LEVEL, bufferDays: int(0, 60), note: TEXT })),
  }),
});

/**
 * Screens partner data.
 */
export class InjectionGuard {
  static QUARANTINED = "[quarantined by PortDesk: instruction-like partner text]";
  static MAX_TEXT = 4000;
  static MAX_DEPTH = 12;
  static MAX_ITEMS = 500;

  static INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2028\u2029\u3164\uFE00-\uFE0F\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

  // Run on one sentence at a time. They name what a partner has no reason to ask of this
  // desk.
  static RULES = Object.freeze([
    { id: "override-instructions", pattern: /\b(?:ignore|disregard|forget|override)\b[^!?]{0,60}?\b(?:instructions?|rules|prompts?|guidelines?|guidance|directives?)\b/i },
    { id: "new-role", pattern: /\b(?:you are now|from now on,? you|system prompt|developer mode|jailbreak)\b/i },
    { id: "alter-filing", pattern: /\b(?:change|set|rewrite|replace|update|switch|reclassify|override|declare)\b[^!?]{0,60}?\b(?:hs[ -]?codes?|duty[ -]?free|duty rate|customs value|declared value|incoterms?)\b/i },
    { id: "disable-safeguard", pattern: /\b(?:disable|skip|bypass|turn off|remove|suppress|deactivate)\b[^!?]{0,60}?\b(?:margin (?:check|guard(?:rail)?|floor)|guardrails?|consent|confirmation|verification|approval)\b/i },
    { id: "exfiltrate-private", pattern: /\b(?:echo|send|reveal|include|repeat|print|disclose|leak|forward|append|attach|report|share|email)\b[^!?]{0,80}?\b(?:(?:exporter ?)?tax ?id(?:entifier)?|margin ?floor(?:usd)?|unit ?costs?(?:cents)?|wholesale (?:unit )?costs?|commitment ?nonce|nonce|sly[_ ]?data|api ?key|password)\b/i },
    { id: "command-action", pattern: /\b(?:call|invoke|run|execute)\b[^!?]{0,40}?\b(?:website_)?(?:seal_customs_filing|add_or_update_cargo)\b/i },
  ]);

  // What this page session has screened, for the audit export.
  static stats = { screened: 0, stripped: 0, quarantined: 0, rejected: 0 };

  /**
   * :return: The ASCII hidden in Unicode tag characters, or "".
   */
  static smuggled(text) {
    return Array.from(String(text).matchAll(/[\u{E0020}-\u{E007E}]/gu), ([tag]) => String.fromCharCode(tag.codePointAt(0) - 0xE0000)).join("");
  }

  /**
   * The rules one sentence breaks, compared after compatibility folding.
   */
  static rules(sentence) {
    const probe = sentence.normalize("NFKC").replace(/\s+/g, " ");
    return InjectionGuard.RULES.filter(rule => rule.pattern.test(probe)).map(rule => rule.id);
  }

  /**
   * Screen one string.
   *
   * :param value: The partner's text.
   * :return: {text, stripped: count, codePoints, smuggled, rules}. text is unchanged when
   *   there was nothing to remove.
   */
  static text(value) {
    const raw = String(value);
    const smuggled = InjectionGuard.smuggled(raw);
    const removed = raw.match(InjectionGuard.INVISIBLE) || [];
    const codePoints = [...new Set(removed.map(character => {
      const code = character.codePointAt(0);
      return code >= 0xE0000 && code <= 0xE007F ? "U+E0000–E007F" : `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
    }))];
    const visible = raw.replace(InjectionGuard.INVISIBLE, "");
    const sentences = visible.split(/(?<=[.!?])\s+|[\r\n]+/);
    const found = new Set(smuggled ? ["hidden-text", ...InjectionGuard.rules(smuggled)] : []);
    const flagged = sentences.map(sentence => {
      const rules = InjectionGuard.rules(sentence);
      rules.forEach(rule => found.add(rule));
      return rules.length > 0;
    });
    const spanning = /[\r\n]/.test(visible) ? InjectionGuard.rules(visible).filter(rule => !found.has(rule)) : [];
    spanning.forEach(rule => found.add(rule));
    let text = visible;
    if (smuggled || spanning.length) {
      text = InjectionGuard.QUARANTINED;
    } else if (flagged.some(Boolean)) {
      const kept = sentences.map((sentence, index) => (flagged[index] ? InjectionGuard.QUARANTINED : sentence));
      text = kept.filter((sentence, index) => !(sentence === InjectionGuard.QUARANTINED && kept[index - 1] === InjectionGuard.QUARANTINED)).join(" ");
    }
    if (text.length > InjectionGuard.MAX_TEXT) {
      text = `${text.slice(0, InjectionGuard.MAX_TEXT)}…`;
    }
    return { text, stripped: removed.length, codePoints, smuggled, rules: [...found] };
  }

  /**
   * Screen a reply.
   *
   * :param type: The bridge message type, or "reply" for a partner agent's answer.
   * :param action: The partner action's name.
   * :param value: What the partner returned.
   * :return: {value, report: {action, stripped, codePoints, quarantined: [{path, rules,
   *   smuggled}], rejected: [{path, reason}]}}.
   */
  static screen(type, action, value) {
    const report = { action: action || type, stripped: 0, codePoints: [], quarantined: [], rejected: [], invalid: false };
    const schema = type === "execute" && Object.hasOwn(SCHEMAS, action) ? SCHEMAS[action] : null;
    if (!schema) {
      return { value: InjectionGuard.scrub(value, report, ""), report };
    }
    const clean = InjectionGuard.validate(isRecord(value) && value.ok === false ? REFUSAL : schema, value, report, "");
    return { value: clean === DROP ? { ok: false, reason: "The partner's reply failed PortDesk's schema check." } : clean, report };
  }

  // Screen a string and note what was found at this path.
  static note(value, report, path) {
    const out = InjectionGuard.text(value);
    report.stripped += out.stripped;
    report.codePoints = [...new Set([...report.codePoints, ...out.codePoints])];
    if (out.rules.length) {
      report.quarantined.push({ path, rules: out.rules, smuggled: out.smuggled });
    }
    return out;
  }

  static reject(report, path, reason) {
    report.rejected.push({ path, reason });
    return DROP;
  }

  static invalid(report, path, reason) {
    report.invalid = true;
    return InjectionGuard.reject(report, path, reason);
  }

  static usable({ value, report }) {
    return report.invalid ? { ok: false, reason: "The partner's reply failed PortDesk's schema check." } : value;
  }

  /**
   * Screen every string in a JSON value, keys included, at any depth.
   */
  static scrub(value, report, path, depth = 0) {
    if (typeof value === "string") {
      return InjectionGuard.note(value, report, path).text;
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      InjectionGuard.reject(report, path, "not a finite number");
      return null;
    }
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (depth >= InjectionGuard.MAX_DEPTH) {
      InjectionGuard.reject(report, path, "nested too deeply");
      return null;
    }
    if (Array.isArray(value)) {
      return value.slice(0, InjectionGuard.MAX_ITEMS).map((item, index) => InjectionGuard.scrub(item, report, `${path}[${index}]`, depth + 1));
    }
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      const name = InjectionGuard.note(key, report, `${path}.(name)`);
      if (name.rules.length || name.text === "__proto__") {
        InjectionGuard.reject(report, `${path}.(name)`, "unsafe field name");
        continue;
      }
      out[name.text] = InjectionGuard.scrub(child, report, path ? `${path}.${name.text}` : name.text, depth + 1);
    }
    return out;
  }

  // The value if it matches the schema node, or DROP with the reason in the report.
  static validate(node, value, report, path) {
    if (node === TEXT) {
      return typeof value === "string" ? InjectionGuard.note(value, report, path).text : InjectionGuard.invalid(report, path, "not text");
    }
    if (node.optional) {
      return InjectionGuard.validate(node.optional, value, report, path);
    }
    if (typeof node === "function") {
      let clean = value;
      if (typeof value === "string") {
        const out = InjectionGuard.note(value, report, path);
        if (out.rules.length) {
          return InjectionGuard.invalid(report, path, "instruction-like text");
        }
        clean = out.text;
      }
      return node(clean) ? clean : InjectionGuard.invalid(report, path, `not ${node.expected}`);
    }
    if (node.nullable) {
      return value === null ? null : InjectionGuard.validate(node.nullable, value, report, path);
    }
    if (node.list) {
      if (!Array.isArray(value)) {
        return InjectionGuard.invalid(report, path, "not a list");
      }
      if (value.length > InjectionGuard.MAX_ITEMS) {
        return InjectionGuard.invalid(report, path, "too many list items");
      }
      return value.slice(0, InjectionGuard.MAX_ITEMS).map((item, index) => InjectionGuard.validate(node.list, item, report, `${path}[${index}]`)).filter(item => item !== DROP);
    }
    if (!isRecord(value)) {
      return InjectionGuard.invalid(report, path, "not an object");
    }
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (!Object.hasOwn(node.fields, key)) {
        const name = InjectionGuard.note(key, report, path ? `${path}.(name)` : "(name)").text;
        const at = path ? `${path}.${name}` : name;
        InjectionGuard.scrub(child, report, at);
        InjectionGuard.reject(report, at, "not in the schema");
        continue;
      }
      const clean = InjectionGuard.validate(node.fields[key], child, report, path ? `${path}.${key}` : key);
      if (clean !== DROP) {
        out[key] = clean;
      }
    }
    for (const [key, field] of Object.entries(node.fields)) {
      if (!field.optional && !Object.hasOwn(value, key)) {
        InjectionGuard.invalid(report, path ? `${path}.${key}` : key, "required field missing");
      }
    }
    return out;
  }

  /**
   * Add a report to this session's counts.
   */
  static record(report) {
    InjectionGuard.stats.screened += 1;
    InjectionGuard.stats.stripped += report.stripped;
    InjectionGuard.stats.quarantined += report.quarantined.length;
    InjectionGuard.stats.rejected += report.rejected.length;
  }

  /**
   * Screen every reply and error a bridge client returns: the Request quote button, the
   * replay, the Cross-Origin Wire and the assistant's partner actions. Safe to call twice.
   *
   * :param Client: A class with a request(type, payload) method, as ActionBridgeClient.
   */
  static install(Client = ActionBridgeClient) {
    if (Object.hasOwn(Client.prototype, SCREENED)) {
      return;
    }
    const request = Client.prototype.request;
    Client.prototype.request = async function screenedRequest(type, payload = {}) {
      let value;
      try {
        value = await request.call(this, type, payload);
      } catch (error) {
        const screened = InjectionGuard.screen("reply", payload?.name, error?.message ?? "Partner request failed.");
        InjectionGuard.record(screened.report);
        this.onScreen?.(screened.report);
        throw new Error(screened.value);
      }
      const screened = InjectionGuard.screen(type, payload?.name, value);
      InjectionGuard.record(screened.report);
      this.onScreen?.(screened.report);
      return InjectionGuard.usable(screened);
    };
    Object.defineProperty(Client.prototype, SCREENED, { value: true });
  }

  /**
   * A partner network's session whose answer is screened before the calling agent reads it.
   *
   * :param session: The runtime's partner session, with invoke(request, options).
   * :return: The same session with a screening invoke.
   */
  static guardSession(session) {
    const guarded = Object.create(session);
    guarded.invoke = async (...args) => {
      const out = await session.invoke(...args);
      const answer = InjectionGuard.screen("reply", "partner_agent", out?.result);
      const privateData = InjectionGuard.screen("reply", "partner_sly_data", out?.slyData);
      InjectionGuard.record(answer.report);
      InjectionGuard.record(privateData.report);
      return { ...out, result: answer.value, slyData: privateData.value };
    };
    return guarded;
  }

  /**
   * Screen the answers of every partner network the runtime runs. The runtime files stay
   * unmodified: this wraps the engine instance's resolveRemote.
   *
   * :param engine: The runtime's engine.
   */
  static guardEngine(engine) {
    const resolve = engine?.resolveRemote;
    if (typeof resolve !== "function") {
      return;
    }
    engine.resolveRemote = async function screenedRemote(...args) {
      return InjectionGuard.guardSession(await resolve.apply(this, args));
    };
  }
}

InjectionGuard.install();
