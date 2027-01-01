// What the compliance approver sees: the customs facts of one filing, the same facts its
// sealed manifest carries. The projection never reads the confidential ledger, so the
// approver's screen cannot show the exporter's tax ID, wholesale costs, margin floor or
// commitment nonce. Both roles share one browser in this demo; a real deployment would
// send the approver the signed public manifest and nothing else. No DOM here, so the Node
// tests run the same code.
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";
import { SlyGuard } from "./sly-guard.js";

/**
 * The blind compliance review.
 */
export class ComplianceReview {
  static BADGE = "BLIND APPROVER VIEW · EXPORTER PRIVATE SLY_DATA HIDDEN";

  static WITHHELD = Object.freeze([
    Object.freeze({ key: "exporterTaxId", label: "Exporter tax ID", why: "sealed only as a salted hash" }),
    Object.freeze({ key: "marginFloorUsd", label: "Margin floor and margin check", why: "commercial, not customs" }),
    Object.freeze({ key: "unitCostCents", label: "Wholesale unit costs", why: "commercial, not customs" }),
    Object.freeze({ key: "commitmentNonce", label: "Commitment nonce", why: "stays with the exporter" }),
  ]);

  static HOLD_REASONS = Object.freeze([
    "Physical inspection of the reefer cargo needed",
    "HS classification needs a second check",
    "Origin proof for the preference claim needs checking",
    "Declared value needs supporting invoices",
  ]);

  // Which decisions each stage allows.
  static STAGES = Object.freeze({
    awaiting: { label: "Not submitted", approve: false, hold: false },
    submitted: { label: "Submitted for approval", approve: true, hold: true },
    stale: { label: "Changed since submission", approve: false, hold: true },
    held: { label: "Held for inspection", approve: false, hold: false },
    sealed: { label: "Sealed · awaiting countersignature", approve: true, hold: true },
    "held-sealed": { label: "Sealed · held for inspection", approve: true, hold: false },
    approved: { label: "Countersigned", approve: false, hold: false },
  });

  /**
   * :param desk: App.page.
   * :return: A key of STAGES.
   */
  static stage(desk) {
    const decision = desk.sealed?.countersignature?.decision;
    if (decision) {
      return decision === "approved" ? "approved" : "held-sealed";
    }
    if (desk.sealed) {
      return "sealed";
    }
    const { status, submission } = desk.review;
    if (status === "submitted") {
      return submission.version === desk.version ? "submitted" : "stale";
    }
    return status === "held" ? "held" : "awaiting";
  }

  /**
   * The facts the approver reviews. Reads public operations only, never desk.vault.
   *
   * :param desk: App.page.
   * :return: Plain JSON.
   */
  static project(desk) {
    const state = desk.getExportState();
    const computed = CustomsEngine.compute(desk.filing);
    const saving = CustomsEngine.ftaSavings(desk.filing);
    const lane = CustomsData.DESTINATIONS[state.destination];
    const quote = state.freightQuote;
    const route = CustomsData.route(state.destination, quote?.mode);
    const manifest = desk.sealed?.manifest || null;
    const submission = desk.review.submission;
    return {
      stage: ComplianceReview.stage(desk),
      version: state.version,
      filingId: state.seal?.filingId || null,
      declarant: manifest?.declarant || submission?.args.declarantName || null,
      submittedAt: submission?.submittedAt || null,
      submittedVersion: submission?.version || null,
      exporter: `${state.exporter.name}, ${state.exporter.city}`,
      corridor: `${route.origin} → ${route.destination}`,
      destination: `${route.destinationName}, ${state.destinationName}`,
      incoterm: state.incoterm,
      agreement: !lane.fta ? "No agreement: MFN rates" : state.claimPreference ? `${lane.fta} claimed (${lane.originDocShort})` : `${lane.fta} not claimed`,
      valuationBasis: state.valuationBasis,
      lines: computed.lines.map(line => ({
        sku: line.sku, name: CustomsData.sku(line.sku).name, hsCode: line.hsCode, quantity: line.quantity,
        invoiceValue: line.customsValue, rate: line.rate, rateBasis: line.rateBasis, duty: line.duty,
      })),
      totals: {
        goodsValue: computed.goodsValue,
        duties: computed.duties,
        importVat: computed.importVat,
        exporterPays: quote ? computed.totalPayable : null,
      },
      saving: { text: saving.text, applies: saving.applies, claimed: saving.claimed, agreement: saving.agreement },
      stressEnvelope: CustomsEngine.stressEnvelope(desk.filing),
      quote: quote
        ? {
          quoteId: quote.quoteId, total: quote.total, carrier: quote.carrier, equipment: quote.equipment, transitDays: quote.transitDays,
          validUntil: quote.validUntil, status: quote.provenance.status, provenance: quote.provenance.label, problems: quote.problems,
        }
        : null,
      documents: state.documents,
      taxIdCommitment: manifest?.exporterTaxIdCommitment || null,
      seal: state.seal,
      countersignature: desk.sealed?.countersignature ? structuredClone(desk.sealed.countersignature) : null,
      holds: desk.review.holds.map(hold => ({ ...hold })),
    };
  }

  // Every string and number in a value.
  static strings(value, out = []) {
    if (value !== null && typeof value === "object") {
      Object.values(value).forEach(child => ComplianceReview.strings(child, out));
    } else if (value !== null && value !== undefined) {
      out.push(String(value));
    }
    return out;
  }

  /**
   * The private values some text holds. Identifiers are searched for everywhere. An
   * amount that equals one of the filing's own public figures is a coincidence.
   *
   * :param texts: Strings shown on the approver's screen.
   * :param ledger: SlyGuard.ledger(desk).
   * :param facts: From project().
   * :return: The private field names found.
   */
  static leaks(texts, ledger, facts) {
    const figures = ComplianceReview.strings(facts);
    return ledger.filter(secret => secret.strings.some(value => (secret.money
      ? !figures.some(figure => SlyGuard.holdsAmount(figure, value)) && texts.some(text => SlyGuard.holdsAmount(text, value))
      : texts.some(text => SlyGuard.holdsId(text, value))))).map(secret => secret.key);
  }
}
