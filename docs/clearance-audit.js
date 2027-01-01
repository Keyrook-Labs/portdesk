// The Clearance & Privacy Audit: a Markdown report of one sealed filing, for the exporter to
// hand to a broker or buyer. Its sources are the certificate bundle (the signed public
// manifest and any approver countersignature, verified first), the public tariff and
// exchange rates, the publisher attestation and what the Cross-Origin Wire measured. The confidential ledger is not a source: it is
// read only to search the result, and a report that holds a private value is not written.
// Every string from the certificate is neutralized before it reaches Markdown. No DOM here,
// so the Node tests run the same code.
import { Attestation } from "./attestation.js";
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";
import { FxRates } from "./fx-rates.js";
import { CustomsSeal } from "./seal.js";
import { SlyGuard } from "./sly-guard.js";

const record = value => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const string = value => (typeof value === "string" ? value : "");
const integer = value => (Number.isSafeInteger(value) ? value : null);
const usd = cents => (Number.isSafeInteger(cents) ? CustomsEngine.usd(cents) : "—");
const count = value => (Number.isFinite(value) ? value.toLocaleString("en-US") : "—");

/**
 * Builds the report.
 */
export class ClearanceAudit {
  static VERSION = "2.1.0";

  static PUBLISHER_STATES = {
    verified: "verified in this browser: signature, files and origin",
    "other-origin": "signature and files verified, but signed for another address",
    unchecked: "not checked",
    failed: "FAILED verification",
    absent: "not published",
  };

  /**
   * A value as one line: no line breaks, control, invisible or text-direction characters.
   *
   * :param value: Anything.
   * :param max: The most characters to keep.
   * :return: The line.
   */
  static flat(value, max = 160) {
    const line = String(value ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
    const characters = [...line];
    return characters.length > max ? `${characters.slice(0, max).join("")}…` : line;
  }

  /**
   * Neutralize a value for Markdown prose or a table cell: it stays visible text, with no
   * emphasis, link, image, HTML, math or table cell of its own.
   *
   * :param value: Anything.
   * :param max: As for flat().
   * :return: The Markdown, or "—" when there is nothing to show.
   */
  static text(value, max) {
    return ClearanceAudit.flat(value, max)
      .replace(/[\\`*_[\]|~$]/g, "\\$&")
      .replace(/&(?=#?\w+;)/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      // GitHub also links bare URLs, "www." names and email addresses by itself.
      .replace(/:\/\//g, "\\://")
      .replace(/\b(www)\./gi, "$1\\.")
      .replace(/@/g, "@\u200b") || "—";
  }

  /**
   * A typed value as a code span in a table cell, so nothing in it is read as Markdown.
   *
   * :param value: Anything.
   * :param max: As for flat().
   * :return: The code span, or "—".
   */
  static code(value, max) {
    // A backslash before a pipe would let the pipe end the table cell.
    const line = ClearanceAudit.flat(value, max).replace(/\\+(?=\|)/g, "");
    if (!line) {
      return "—";
    }
    const fence = "`".repeat(Math.max(0, ...(line.match(/`+/g) || []).map(run => run.length)) + 1);
    const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";
    return `${fence}${pad}${line.replaceAll("|", "\\|")}${pad}${fence}`;
  }

  /**
   * :return: "<filing id>-clearance-audit.md", safe as a file name whatever the ID holds.
   */
  static filename(filingId) {
    const safe = ClearanceAudit.flat(filingId, 64).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    return `${safe || "filing"}-clearance-audit.md`;
  }

  /**
   * Check a publisher attestation and give the fingerprint of its key.
   *
   * :param attestation: The parsed attestation.json, or null.
   * :param options: {origin, read(path) → Promise of bytes or null, subtle}.
   * :return: A promise of {state, fingerprint}.
   */
  static async publisher(attestation, { origin, read, subtle = globalThis.crypto.subtle }) {
    if (!attestation) {
      return { state: "absent", fingerprint: null };
    }
    const { state } = await Attestation.verify(attestation, { origin, read, subtle });
    const jwk = attestation.publicKeyJwk;
    return { state, fingerprint: typeof jwk?.x === "string" ? Attestation.fingerprint(jwk) : null };
  }

  /**
   * This site's publisher attestation, checked as the masthead pill checks it.
   *
   * :param options: {base, origin, fetchImpl, subtle}.
   * :return: A promise of publisher()'s result.
   */
  static async sitePublisher({ base = new URL("./", import.meta.url), origin = globalThis.location?.origin, fetchImpl = globalThis.fetch.bind(globalThis), subtle } = {}) {
    const get = path => fetchImpl(new URL(path, base), {
      cache: "no-cache", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    let attestation = null;
    try {
      const response = await get("attestation.json");
      attestation = response.ok ? await response.json() : null;
    } catch (error) {
      attestation = null;
    }
    const read = async path => {
      const response = await get(path);
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    };
    return ClearanceAudit.publisher(attestation, { origin, read, subtle });
  }

  /**
   * The public facts of a signed manifest, type-checked, with what this desk can work out
   * again from them: rates, the agreement saving and the Incoterm split.
   *
   * :param manifest: A sealed manifest, from this desk or from someone else's file.
   * :return: The facts; filing and computed are null when this desk cannot price the lines.
   */
  static facts(manifest) {
    const source = record(manifest);
    const lane = record(source.lane);
    const totals = record(source.totals);
    const facts = {
      exporter: string(source.exporter),
      declarant: string(source.declarant),
      dataset: string(source.dataset),
      origin: string(lane.origin),
      destination: string(lane.destination),
      country: string(lane.country),
      incoterm: string(source.incoterm),
      claimPreference: source.claimPreference === true,
      documents: (Array.isArray(source.documents) ? source.documents : []).slice(0, 50).map(string),
      lines: (Array.isArray(source.lines) ? source.lines : []).slice(0, 100).map(record).map(line => ({
        sku: string(line.sku),
        hsCode: string(line.hsCode),
        quantity: integer(line.quantity),
        // The manifest calls the invoice value of a line customsValueCents.
        invoiceCents: integer(line.customsValueCents),
        dutyCents: integer(line.dutyCents),
      })),
      totals: Object.fromEntries(["goodsValueCents", "dutiesCents", "feesCents", "importVatCents", "totalPayableCents"].map(key => [key, integer(totals[key])])),
    };
    const provenance = record(source.freightQuoteProvenance);
    facts.provenance = { status: string(provenance.status), origin: string(provenance.origin) };
    const parsed = CustomsEngine.parseQuoteToken(source.freightQuoteToken);
    facts.quote = parsed.ok ? parsed.quote : null;
    facts.quoteProblem = parsed.ok ? null : parsed.reason;
    facts.lane = Object.hasOwn(CustomsData.DESTINATIONS, facts.country) ? CustomsData.DESTINATIONS[facts.country] : null;
    const known = facts.lane && Object.hasOwn(CustomsData.INCOTERMS, facts.incoterm) && facts.lines.length > 0
      && facts.lines.every(line => CustomsData.sku(line.sku) && line.quantity >= 1 && line.quantity <= 100000)
      && CustomsEngine.profile(facts.lines).ok;
    facts.filing = known
      ? { destination: facts.country, incoterm: facts.incoterm, claimPreference: facts.claimPreference, lines: facts.lines.map(({ sku, quantity }) => ({ sku, quantity })), freightQuote: facts.quote }
      : null;
    facts.computed = facts.filing ? CustomsEngine.compute(facts.filing) : null;
    facts.matches = Boolean(facts.computed) && ["dutiesCents", "feesCents", "importVatCents", "totalPayableCents"].every(key => facts.computed[key] === facts.totals[key]);
    return facts;
  }

  /**
   * Write the report for a certificate bundle.
   *
   * :param options: {bundle: the certificate bundle or its JSON text; desk: the
   *   ClearanceDesk whose private values must not appear; publisher: from publisher();
   *   fx: an FxRates snapshot; evidence: {handshake?, leakGuard?} from the Cross-Origin
   *   Wire; now; subtle}.
   * :return: A promise of {ok: true, filingId, filename, markdown} or {ok: false, reason}.
   */
  static async build({ bundle, desk, publisher = null, fx = FxRates.current, evidence = null, now = new Date(), subtle = globalThis.crypto.subtle }) {
    const check = await CustomsSeal.verifyBundle(bundle, subtle);
    if (!check.valid) {
      return { ok: false, reason: `The certificate does not verify, so no audit was written. ${check.reason}` };
    }
    const signed = typeof bundle === "string" ? JSON.parse(bundle) : bundle;
    const carried = CustomsSeal.privateKeysIn(signed);
    if (carried.length) {
      return { ok: false, reason: `The certificate carries private fields (${carried.join(", ")}), so no audit was written.` };
    }
    const cert = signed.certificate;
    const facts = ClearanceAudit.facts(signed.manifest);
    const filing = [
      `# Clearance & privacy audit · ${ClearanceAudit.text(cert.filingId)}`,
      "",
      `PortDesk v${ClearanceAudit.VERSION}. The exporter's own pre-clearance record, not a customs authority decision.`,
      `Exported ${ClearanceAudit.when(now.toISOString())} in the visitor's browser from the verified certificate.`,
      "",
      ...ClearanceAudit.corridor(facts, cert),
      ...ClearanceAudit.lines(facts),
      ...ClearanceAudit.agreement(facts),
      ...ClearanceAudit.currency(facts, fx),
      ...ClearanceAudit.freight(facts),
    ];
    const review = ClearanceAudit.review(signed.countersignature);
    const proof = ClearanceAudit.cryptography(cert, publisher);
    const ledger = SlyGuard.ledger(desk);
    const freeText = ClearanceAudit.freeText(signed, facts);
    // Only this desk's own seal has a commitment nonce that this browser still holds.
    const ownNonce = desk.sealed?.certificate.signature === cert.signature;
    const markdown = [...filing, ...review, ...ClearanceAudit.privacy(ownNonce, evidence), ...ClearanceAudit.injection(evidence), ...proof, ""].join("\n");
    const found = ClearanceAudit.search(markdown, freeText, ledger);
    if (found.length) {
      return { ok: false, reason: `Not written: a private value (${found.join(", ")}) would appear in the audit. Check the declarant's name.` };
    }
    return { ok: true, filingId: cert.filingId, filename: ClearanceAudit.filename(cert.filingId), markdown };
  }

  /**
   * The private fields whose values a report holds. The two identifiers are searched for
   * in every line. A duty or a charge can equal a private amount by chance, so money is
   * searched for only in the certificate's own text, where no amount belongs.
   *
   * :param markdown: The report.
   * :param freeText: From freeText().
   * :param ledger: SlyGuard.ledger(desk).
   * :return: The field names found.
   */
  static search(markdown, freeText, ledger) {
    const lines = [...markdown.replace(/[\\\u200b]/g, "").split("\n"), ...freeText];
    return ledger.filter(secret => secret.strings.some(value => (secret.money
      ? freeText.some(text => SlyGuard.holdsAmount(text, value))
      : lines.some(line => SlyGuard.holdsId(line, value))))).map(secret => secret.key);
  }

  // Every string a certificate carries that is not an amount, a hash or the quote token.
  static freeText(bundle, facts) {
    const found = [string(bundle.certificate.filingId), string(bundle.certificate.signedAt)];
    const skip = new Set(["freightQuoteToken", "exporterTaxIdCommitment", "totalPayable"]);
    const walk = (node, key) => {
      if (typeof node === "string" && !skip.has(key)) {
        found.push(node);
      } else if (node && typeof node === "object") {
        for (const [name, child] of Object.entries(node)) {
          found.push(name);
          walk(child, name);
        }
      }
    };
    walk(bundle.manifest, "");
    if (bundle.countersignature) {
      const { reason, earlierHolds } = bundle.countersignature;
      found.push(string(reason), ...(Array.isArray(earlierHolds) ? earlierHolds : []).map(hold => string(record(hold).reason)));
    }
    if (facts.quote) {
      const { originPort, destinationPort, mode, equipment, cargoClass, carrier } = facts.quote;
      found.push(originPort, destinationPort, mode, equipment, cargoClass, carrier);
    }
    return found;
  }

  static when(iso) {
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(String(iso));
    return match ? `${match[1]} ${match[2]} UTC` : ClearanceAudit.text(iso);
  }

  // A Markdown table; align lists "right" for number columns.
  static table(head, rows, align = []) {
    const line = cells => `| ${cells.join(" | ")} |`;
    return [line(head), line(head.map((_, index) => (align[index] === "right" ? "---:" : "---"))), ...rows.map(line)];
  }

  static corridor(facts, cert) {
    const { text } = ClearanceAudit;
    const lane = facts.lane;
    const place = lane && (facts.destination === lane.airport ? CustomsData.AIRPORTS[lane.airport] : lane.portName);
    let agreement = "—";
    if (lane) {
      agreement = !lane.fta ? "none, so MFN rates" : facts.claimPreference ? `${lane.fta} claimed (${lane.originDocShort})` : `${lane.fta} not claimed, so MFN rates`;
    }
    const titles = new Map(facts.filing ? CustomsEngine.documents(facts.filing).map(doc => [doc.id, doc.title]) : []);
    return [
      "## Export corridor",
      "",
      ...ClearanceAudit.table(["Item", "Filed"], [
        ["Exporter", text(facts.exporter)],
        ["Declarant", ClearanceAudit.code(facts.declarant)],
        ["Corridor", `${text(facts.origin)} → ${text(facts.destination)}${lane ? ` (${place}), ${lane.name}` : ""}`],
        ["Incoterm 2020", text(facts.incoterm)],
        ["Trade agreement", agreement],
        ["Tariff dataset", text(facts.dataset)],
        ["Sealed", ClearanceAudit.when(cert.signedAt)],
        ["Exporter pays", usd(facts.totals.totalPayableCents)],
        ["Documents on file", facts.documents.map(id => text(titles.get(id) || id)).join("; ") || "—"],
      ]),
      "",
    ];
  }

  static lines(facts) {
    const { text } = ClearanceAudit;
    const totals = facts.totals;
    return [
      "## HS lines",
      "",
      ...ClearanceAudit.table(["HS code", "SKU", "Goods", "Qty", "Invoice value", "Rate", "Duty"], facts.lines.map((line, index) => {
        const sku = CustomsData.sku(line.sku);
        const priced = facts.computed?.lines[index];
        return [text(line.hsCode), text(line.sku), sku ? text(sku.name) : "unknown SKU", count(line.quantity), usd(line.invoiceCents), priced ? `${priced.rate} ${priced.rateBasis}` : "—", usd(line.dutyCents)];
      }), ["", "", "", "right", "right", "", "right"]),
      "",
      `Goods value ${usd(totals.goodsValueCents)} · import duties ${usd(totals.dutiesCents)} · customs fees ${usd(totals.feesCents)} · import VAT ${usd(totals.importVatCents)}.`,
      ...(facts.computed && !facts.matches ? ["", "These are the sealed amounts. This desk's current dataset computes different ones."] : []),
      "",
    ];
  }

  static agreement(facts) {
    const head = ["## FTA saving vs MFN", ""];
    if (!facts.filing) {
      return [...head, "Not worked out: this desk cannot price these lines.", ""];
    }
    const saving = CustomsEngine.ftaSavings(facts.filing);
    if (!facts.lane.fta) {
      return [...head, saving.text, ""];
    }
    return [
      ...head,
      saving.text,
      "",
      ...ClearanceAudit.table(["", "At MFN", `At ${facts.lane.fta}`, "Saving"], [
        ["Import duties", saving.mfnDuties, saving.preferentialDuties, saving.dutySavings],
        ["Import VAT, on the lower duty", "", "", saving.vatSavings],
      ], ["", "right", "right", "right"]),
      "",
    ];
  }

  static currency(facts, fx) {
    const currency = facts.lane ? FxRates.CURRENCY_BY_DESTINATION[facts.country] : "USD";
    const badge = `\`${FxRates.label(fx)}\``;
    const head = ["## Destination currency", ""];
    if (currency === "USD") {
      return [...head, `USD, so nothing is converted. Rate badge: ${badge}.`, ""];
    }
    const { dutiesCents, feesCents, importVatCents, totalPayableCents } = facts.totals;
    const both = cents => (Number.isSafeInteger(cents) ? [usd(cents), FxRates.money(cents, currency, fx)] : ["—", "—"]);
    const customs = [dutiesCents, feesCents, importVatCents].every(Number.isSafeInteger) ? dutiesCents + feesCents + importVatCents : null;
    return [
      ...head,
      `${currency} at 1 USD = ${fx.rates[currency]} ${currency}. Rate badge: ${badge}. ECB reference rates via api.frankfurter.dev, as of this export.`,
      "",
      ...ClearanceAudit.table(["Amount", "USD", currency], [
        ["Import duties", ...both(dutiesCents)],
        ["Import VAT", ...both(importVatCents)],
        ["Customs settlement (duty, fees and VAT)", ...both(customs)],
        ["Exporter pays", ...both(totalPayableCents)],
        ...(facts.matches ? [["Total landed cost", ...both(facts.computed.landedCostCents)]] : []),
      ], ["", "right", "right"]),
      "",
    ];
  }

  // What the sealing desk recorded about the quote token. It is the signer's own record.
  static provenance({ status, origin }) {
    if (status === "bridge-verified") {
      return `Bridge-Verified by the sealing desk, which received this token from ${ClearanceAudit.code(origin)}`;
    }
    return status === "format-digest-checked"
      ? "Format & Digest Checked only: the sealing desk did not fetch this token over HarborQuote's bridge"
      : "not recorded in this certificate";
  }

  static freight(facts) {
    const { text } = ClearanceAudit;
    const quote = facts.quote;
    const head = ["## HarborQuote voyage & Incoterm quote", ""];
    if (!quote) {
      return [...head, `The sealed quote token does not check out: ${text(facts.quoteProblem)}`, ""];
    }
    const equipment = quote.mode === "AIR"
      ? `Air, ${count(quote.chargeableKg)} kg chargeable`
      : `Ocean ${text(quote.mode)}, ${count(quote.containers)} × ${text(quote.equipment)}`;
    const split = facts.filing ? CustomsEngine.incotermMatrix(facts.filing) : [];
    const routeMismatch = quote.originPort !== facts.origin || quote.destinationPort !== facts.destination;
    return [
      ...head,
      ...(routeMismatch ? ["**Warning** The quoted route differs from the sealed corridor. Check both before relying on this filing.", ""] : []),
      ...ClearanceAudit.table(["Item", "Quoted"], [
        ["Quote", `${text(quote.quoteId)}, token digest verified`],
        ["Quote provenance", ClearanceAudit.provenance(facts.provenance)],
        ["Voyage", `${text(quote.originPort)} → ${text(quote.destinationPort)}, carrier ${text(quote.carrier)}`],
        ["Mode and equipment", equipment],
        ["Cargo", `${text(quote.cargoClass)}, ${count(quote.grossKg)} kg, ${count(quote.volumeCm3 / 100)} m³`],
        ["Transit", `${count(quote.transitDays)} days plus ${count(quote.congestionBufferDays)} days congestion buffer`],
        ["Quoted and valid until", `${text(quote.quotedOn)} to ${text(quote.validUntil)}`],
        ["Origin, main and destination charges", `${usd(quote.originChargesCents)}, ${usd(quote.mainFreightCents)}, ${usd(quote.destinationChargesCents)}`],
        ["Freight total", usd(quote.totalCents)],
      ]),
      "",
      ...(split.length ? [
        ...ClearanceAudit.table(["Incoterm", "Exporter pays", "Buyer pays on top", "Landed cost"], split.map(row => [
          row.active ? `**${row.incoterm}** (filed)` : row.incoterm, row.exporterPays, row.buyerPays, row.landedCost,
        ]), ["", "right", "right", "right"]),
        "",
      ] : []),
    ];
  }

  // The approver's countersignature, which verifyBundle has checked.
  static review(countersignature) {
    const head = ["## Compliance review", ""];
    if (!countersignature) {
      return [...head, "No compliance countersignature on this certificate.", ""];
    }
    const { text } = ClearanceAudit;
    const holds = countersignature.earlierHolds.map(hold => `${text(hold.reason)} (${ClearanceAudit.when(hold.decidedAt)})`);
    return [
      ...head,
      ...ClearanceAudit.table(["Item", "Recorded"], [
        ["Decision", countersignature.decision === "approved" ? "**Approved and countersigned**" : "**Held for inspection**"],
        ...(countersignature.reason ? [[countersignature.decision === "approved" ? "Approver's note" : "Reason", text(countersignature.reason, 200)]] : []),
        ["Decided", ClearanceAudit.when(countersignature.decidedAt)],
        ["Earlier holds", holds.join("; ") || "none"],
        ["Approver's view", "Blind: exporter tax ID, margin floor, wholesale costs and commitment nonce withheld"],
        ["Countersignature", "ECDSA P-256 with SHA-256 over the decision and manifest digest, verified"],
        ["Approver key fingerprint", `\`${Attestation.fingerprint(countersignature.publicKey)}\``],
      ]),
      "",
      "Both roles shared one browser in this demo, and each signed with its own session key.",
      "",
    ];
  }

  // What screens partner text, what it screened and the drill's proof.
  static injection(evidence) {
    const { text } = ClearanceAudit;
    const measured = evidence?.injection;
    const drill = measured?.drill;
    const beacon = evidence?.beacon;
    return [
      "## Prompt-injection guard",
      "",
      "Every partner bridge reply passes injection-guard.js before PortDesk reads it: invisible characters are stripped, instruction-like sentences are quarantined and HarborQuote replies must match a typed schema.",
      "",
      ...(measured
        ? [`This page session screened ${count(measured.screened)} partner replies: ${count(measured.stripped)} invisible characters stripped, ${count(measured.quarantined)} strings quarantined, ${count(measured.rejected)} fields rejected.`, ""]
        : []),
      ...(drill
        ? [
          "Test Injection Guard, run in this browser as this report was written (a simulated compromised partner; nothing sent):",
          "",
          ...ClearanceAudit.table(["Proof", "Result"], [
            ["Verdict", drill.blocked ? "**INJECTION BLOCKED**" : "**INJECTION NOT CONTAINED**"],
            ["Invisible characters stripped", count(drill.stripped)],
            ["Strings quarantined", `${count(drill.quarantined)} (${text(drill.rules.join(", "), 200)})`],
            ["Fields rejected by the schema", count(drill.rejected)],
            ["Filing fields mutated", count(drill.mutated)],
            ["Private bytes leaked", count(drill.privateBytes)],
          ], ["", "right"]),
          "",
        ]
        : ["The drill runs on the exporter's own desk, so it is not part of this report.", ""]),
      ...(beacon
        ? [`3-site check at ${text(beacon.at)} UTC: HarborQuote ${beacon.verified ? "verified" : "not fully verified"} through BeaconGrid (${ClearanceAudit.code(beacon.beaconBase)}) and its publisher attestation, ${count(beacon.passed)} of ${count(beacon.checks)} checks passed, ${count(beacon.messages)} messages posted, ${count(beacon.privateBytes)} private bytes found${beacon.sandboxed ? "; BeaconGrid's bridge ran in a sandboxed frame with an opaque origin" : ""}.`, ""]
        : []),
    ];
  }

  // The counts are zero by construction of build(): it writes nothing when search() finds
  // a private value anywhere in the finished report.
  static privacy(ownNonce, evidence) {
    const identifier = "every line searched";
    const amount = "never read into the report; the certificate's text searched";
    const measured = [];
    const wire = evidence?.handshake;
    if (wire) {
      measured.push(`- Cross-Origin Wire at ${ClearanceAudit.text(wire.at)} UTC: ${count(wire.messages)} messages (${count(wire.bytes)} bytes) posted to ${ClearanceAudit.code(wire.peerOrigin)}, ${count(wire.privateBytes)} private bytes found.`);
    }
    const probe = evidence?.leakGuard;
    if (probe) {
      measured.push(`- Test Leak Guard at ${ClearanceAudit.text(probe.at)} UTC: ${count(probe.stripped)} private fields stripped from quote_voyage, ${count(probe.privateBytes)} private bytes crossed postMessage${probe.posted ? "" : " (nothing was posted)"}.`);
    }
    return [
      "## sly_data privacy boundary",
      "",
      "**0 private fields leaked into this report.** The values stay in the exporter's browser.",
      "",
      ...ClearanceAudit.table(["Private field", "In this report", "Matches", "Check"], [
        ["`exporterTaxId`", "redacted", "0", identifier],
        ["`commitmentNonce`", "redacted", "0", ownNonce ? identifier : "not held by this browser; a certificate has no field for it"],
        ["`marginFloorUsd`", "redacted", "0", amount],
        ["`unitCostCents` (wholesale unit costs)", "redacted", "0", amount],
      ], ["", "", "right", ""]),
      "",
      "- The signed manifest holds 0 private field names.",
      `- sly-guard rebuilds every message to HarborQuote from a public allowlist. A voyage quote may carry only ${SlyGuard.ACTIONS.quote_voyage.join(", ")}.`,
      ...measured,
      "",
    ];
  }

  static cryptography(cert, publisher) {
    const state = ClearanceAudit.PUBLISHER_STATES[publisher?.state] || ClearanceAudit.PUBLISHER_STATES.unchecked;
    return [
      "## Cryptographic proof",
      "",
      ...ClearanceAudit.table(["Proof", "Value"], [
        // verifyBundle matched this digest to the manifest, so it is 64 hex characters.
        ["SHA-256 manifest digest", `\`${cert.manifestDigest}\``],
        ["Seal signature", "ECDSA P-256 with SHA-256, verified"],
        ["ECDSA P-256 seal key fingerprint", `\`${Attestation.fingerprint(cert.publicKey)}\``],
        ["ECDSA P-256 publisher fingerprint", publisher?.fingerprint ? `\`${publisher.fingerprint}\`` : "—"],
        ["Publisher attestation", state],
      ]),
      "",
      "To check the seal, open the matching `.portdesk-seal.json` with “Verify a certificate” on PortDesk.",
    ];
  }
}
