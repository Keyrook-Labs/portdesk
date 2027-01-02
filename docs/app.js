// PortDesk page script. It creates the one page object, App.page, that both the page's
// own buttons and the assistant's website_* actions call, so both follow the same rules.
// The confidential vault (wholesale costs, margin floor, exporter tax ID) lives only in
// this object and in this browser's localStorage. No method returns its values. The object
// also keeps this session's receipts for quote tokens that came over HarborQuote's bridge,
// and refuses every change while a seal is being signed. A second role, the compliance
// approver, can countersign or hold a submitted filing; those methods are page only.
import { CustomsData } from "./customs-data.js";
import { CustomsEngine } from "./customs-engine.js";
import { CustomsSeal } from "./seal.js";
import { Digest } from "./digest.js";
import { FxRates } from "./fx-rates.js";
import { SlyGuard } from "./sly-guard.js";
import { InjectionGuard } from "./injection-guard.js";

/**
 * Browser-local private values, kept out of every action result.
 */
export class ConfidentialVault {
  static STORAGE_KEY = "portdesk.vault.v1";

  // Demo values for the fictional exporter. The visitor can change them on the page.
  static DEFAULTS = {
    taxId: "0312345678",
    minMarginBp: 1200,
    unitCostCents: {
      "SHRIMP-1620": 7350, "MANGO-CATCHU": 1090, "TUNA-LOIN-YF": 15800, "LIB-48V-2K": 47900, "GW-IOT-5G": 12100,
      "MCU-M7-REEL": 418000, "IVD-PCR-96": 27300, "US-PROBE-C5": 168000, "BRG-6205-50": 6600, "PUMP-CF-7K5": 86500,
      "SQUID-LOLIGO": 5689,
    },
  };

  /**
   * Load the vault from storage, or use the demo values.
   *
   * :param storage: A Storage-like object, or null.
   */
  constructor(storage) {
    this.storage = storage;
    let saved = null;
    try {
      saved = storage ? JSON.parse(storage.getItem(ConfidentialVault.STORAGE_KEY) || "null") : null;
    } catch (error) {
      saved = null;
    }
    const base = structuredClone(ConfidentialVault.DEFAULTS);
    this.values = saved && typeof saved === "object" ? { ...base, ...saved, unitCostCents: { ...base.unitCostCents, ...(saved.unitCostCents || {}) } } : base;
  }

  /**
   * Change private values after checking them all.
   *
   * :param changes: {taxId?, minMarginPct?, unitCosts?: {sku: dollars}}.
   * :return: {ok: true} or {ok: false, reason, field}.
   */
  update(changes) {
    const next = structuredClone(this.values);
    if (changes.taxId !== undefined) {
      const taxId = String(changes.taxId).trim();
      if (!/^[0-9A-Z-]{6,20}$/i.test(taxId)) {
        return { ok: false, reason: "The tax ID needs 6 to 20 letters, digits or dashes.", field: "taxId" };
      }
      next.taxId = taxId;
    }
    if (changes.minMarginPct !== undefined) {
      const pct = Number(changes.minMarginPct);
      if (!Number.isFinite(pct) || pct < 0 || pct > 80) {
        return { ok: false, reason: "The margin floor must be between 0% and 80%.", field: "minMarginPct" };
      }
      next.minMarginBp = Math.round(pct * 100);
    }
    for (const [sku, dollars] of Object.entries(changes.unitCosts || {})) {
      const cents = Math.round(Number(dollars) * 100);
      if (!CustomsData.sku(sku) || !Number.isFinite(cents) || cents < 0) {
        return { ok: false, reason: `The unit cost for ${sku} must be zero or more.`, field: "unitCosts" };
      }
      next.unitCostCents[sku] = cents;
    }
    this.values = next;
    try {
      this.storage?.setItem(ConfidentialVault.STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      // Private mode can refuse storage. The values still hold for this page.
    }
    return { ok: true };
  }

  /**
   * Show the tax ID with all but its last three characters hidden.
   *
   * :return: The masked tax ID.
   */
  maskedTaxId() {
    const id = this.values.taxId;
    return `${"•".repeat(Math.max(0, id.length - 3))}${id.slice(-3)}`;
  }
}

/**
 * The export clearance desk: one draft filing, its documents, its freight quote and its
 * seal. Every operation checks its whole input before it changes anything and returns
 * {ok: false, reason, field} when it refuses.
 */
export class ClearanceDesk {
  // A new filing starts as the Rotterdam lane.
  static SEED = CustomsData.CORRIDORS[0].draft;

  static MAX_LINES = 12;
  static MAX_QUANTITY = 100000;
  static SEALING = "Filing is currently being sealed.";

  /**
   * :param options: {storage, clock, subtle, partnerPage}.
   */
  constructor(options = {}) {
    this.vault = new ConfidentialVault(options.storage || null);
    this.clock = options.clock || (() => new Date());
    this.subtle = options.subtle || globalThis.crypto?.subtle;
    this.partnerPage = options.partnerPage || (() => "http://localhost:8081/");
    this.listeners = new Set();
    this.version = 1;
    this.sealing = false;
    this.signingKey = null;
    // Quote token -> {origin, action, receivedAt}, for this page session only.
    this.quoteReceipts = new Map();
    this.loadDraft(ClearanceDesk.SEED);
  }

  /**
   * Start a fresh draft from a template.
   *
   * :param template: {destination, incoterm, claimPreference, lines}.
   */
  loadDraft(template) {
    this.filing = {
      destination: template.destination,
      incoterm: template.incoterm,
      claimPreference: template.claimPreference,
      lines: template.lines.map(line => ({ ...line })),
      freightQuote: null,
      quoteSource: null,
    };
    this.attested = new Set();
    this.sealed = null;
    this.lastPreview = null;
    // The compliance review: "none", "submitted", "held" or "approved".
    this.review = { status: "none", submission: null, holds: [] };
  }

  /**
   * Subscribe to changes, for the view.
   *
   * :param listener: Called after every change.
   * :return: An unsubscribe function.
   */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed() {
    this.version += 1;
    this.notify();
  }

  notify() {
    for (const listener of this.listeners) {
      listener(this);
    }
  }

  // The answer to every change asked for while a seal is being signed.
  sealingRefusal() {
    return { ok: false, reason: ClearanceDesk.SEALING, field: "status" };
  }

  /**
   * Remember a quote token that HarborQuote's action bridge returned to this page. Page
   * only: no action reaches it, so neither the assistant nor a pasted token can claim it.
   *
   * :param receipt: {token, origin, action}.
   */
  recordBridgeQuote({ token, origin, action }) {
    this.quoteReceipts.set(token.trim(), { origin, action, receivedAt: this.clock().toISOString() });
    if (!this.sealed && this.filing.freightQuote?.token === token.trim()) {
      // Only the description of the attached quote changed, so the version stands.
      this.notify();
    }
  }

  /**
   * How this session came by a quote token.
   *
   * :param token: The quote token.
   * :return: See CustomsEngine.quoteProvenance.
   */
  quoteProvenance(token) {
    return CustomsEngine.quoteProvenance(this.quoteReceipts.get(token));
  }

  /**
   * Today as YYYY-MM-DD and as a weekday date, from the clock each time.
   *
   * :return: {iso, label}.
   */
  today() {
    const now = this.clock();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const label = now.toLocaleDateString("en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric" });
    return { iso, label };
  }

  static catalogIds() {
    return CustomsData.skuIds();
  }

  /**
   * The lane this filing ships on.
   *
   * :param mode: "OCEAN", "LCL" or "AIR".
   * :return: {origin, destination}.
   */
  lane(mode = this.filing.freightQuote?.mode) {
    const { origin, destination } = CustomsData.route(this.filing.destination, mode);
    return { origin, destination };
  }

  /**
   * What HarborQuote needs to quote this cargo: lane, mode, class, weight and volume.
   * No prices, no names, no tax ID.
   *
   * :param mode: "OCEAN", "LCL" or "AIR".
   * :return: {ok, args, requestText} or a refusal.
   */
  freightRequest(mode = "OCEAN") {
    const profile = CustomsEngine.profile(this.filing.lines);
    if (!profile.ok) {
      return profile;
    }
    if (!this.filing.lines.length) {
      return { ok: false, reason: "Add cargo before asking for freight.", field: "lines" };
    }
    const lane = this.lane(mode);
    const args = {
      originPort: lane.origin,
      destinationPort: lane.destination,
      mode: mode,
      cargoClass: profile.cargoClass,
      grossKg: profile.grossKg,
      volumeM3: profile.volumeM3,
    };
    const modeText = { OCEAN: "ocean FCL", LCL: "ocean LCL", AIR: "air" }[mode];
    return {
      ok: true,
      args: args,
      requestText: `Quote ${modeText} ${lane.origin} to ${lane.destination}, ${profile.cargoClass} cargo, ${profile.grossKg} kg, ${profile.volumeM3} m3. Give the quote token.`,
    };
  }

  /**
   * The documents this filing needs, with whether a person marked each as on file.
   *
   * :return: [{id, title, reasons, onFile}].
   */
  documents() {
    return CustomsEngine.documents(this.filing).map(doc => ({ ...doc, onFile: this.attested.has(doc.id) }));
  }

  /**
   * Read the whole public state. Private vault values are never in it.
   *
   * :return: Plain JSON.
   */
  getExportState() {
    const today = this.today();
    const lane = CustomsData.DESTINATIONS[this.filing.destination];
    const profile = CustomsEngine.profile(this.filing.lines);
    const quote = this.filing.freightQuote;
    const route = CustomsData.route(this.filing.destination, quote?.mode);
    const request = this.freightRequest(quote?.mode === "FCL" ? "OCEAN" : quote?.mode);
    const harborquotePage = this.partnerPage();
    return {
      today: today.iso,
      todayLabel: today.label,
      dataset: CustomsData.DATASET,
      exporter: { name: CustomsData.EXPORTER.name, city: CustomsData.EXPORTER.city, originPort: `${CustomsData.EXPORTER.originPort} (${CustomsData.EXPORTER.originPortName})`, originAirport: CustomsData.EXPORTER.originAirport },
      version: this.version,
      status: this.sealed ? "sealed" : "draft",
      destination: this.filing.destination,
      destinationName: lane.name,
      destinationPort: `${route.destination} (${route.destinationName})`,
      valuationBasis: lane.basis,
      agreement: lane.fta,
      incoterm: this.filing.incoterm,
      incotermMeaning: CustomsData.INCOTERMS[this.filing.incoterm],
      claimPreference: this.filing.claimPreference,
      lines: this.filing.lines.map(line => {
        const sku = CustomsData.sku(line.sku);
        return { sku: sku.id, name: sku.name, hsCode: CustomsEngine.hsDotted(sku.hs), quantity: line.quantity, unit: sku.unit, unitPrice: CustomsEngine.usd(sku.unitPriceCents), lineValue: CustomsEngine.usd(sku.unitPriceCents * line.quantity), temperature: CustomsData.REGIMES[sku.regime] };
      }),
      shipment: profile.ok ? { grossKg: profile.grossKg, volumeM3: profile.volumeM3, cargoClass: profile.cargoClass, cubeEstimate: CustomsEngine.cubePlan(profile) } : { problem: profile.reason },
      freightQuote: quote ? this.publicQuote(quote) : null,
      harborquoteRequest: request.ok ? request.requestText : null,
      partnerLinks: {
        "HarborQuote Freight Desk": harborquotePage,
        "BeaconGrid Trust Registry": "https://keyrook-labs.github.io/beacongrid/",
        "ClearRemit Desk": "https://mnbvcxzz1375.github.io/clearremit-desk/",
        "TariffBeacon Rules Authority": "https://tariffbeacon-rules-peer.pinnaclefi-app.workers.dev/",
      },
      fx: this.fxState(),
      incotermComparison: quote ? CustomsEngine.incotermMatrix(this.filing).map(({ incoterm, active, exporterPays, buyerPays, landedCost }) => ({ incoterm, active, exporterPays, buyerPays, landedCost })) : null,
      ftaSavings: (({ agreement, claimed, dutySavings, vatSavings, mfnRates, text }) => ({ agreement, claimed, dutySavings: dutySavings || null, vatSavings: vatSavings || null, mfnRates, text }))(CustomsEngine.ftaSavings(this.filing)),
      documents: this.documents().map(doc => ({ id: doc.id, title: doc.title, onFile: doc.onFile })),
      catalog: CustomsData.SKUS.map(sku => ({ sku: sku.id, name: sku.name, sector: CustomsData.SECTORS[sku.sector], hsCode: CustomsEngine.hsDotted(sku.hs), unit: sku.unit, unitPrice: CustomsEngine.usd(sku.unitPriceCents), temperature: sku.regime })),
      seal: this.sealed ? { filingId: this.sealed.certificate.filingId, manifestDigest: this.sealed.certificate.manifestDigest, signedAt: this.sealed.certificate.signedAt, totalPayable: this.sealed.manifest.totals.totalPayable } : null,
      complianceReview: this.complianceSummary(),
      confidentialLedger: "Wholesale unit costs, the margin floor and the exporter tax ID stay in this browser. No tool returns them; the filing check reports only pass or warn.",
      pageFacts: {
        documentsRule: "Only a person can mark a document as on file, with the checkboxes on the page.",
        approvalRule: "Only a person can submit a filing for compliance approval, countersign it or hold it, with the buttons on the page.",
        harborquotePage,
        cannotDo: "PortDesk cannot submit to a customs authority, pay duties, book freight, issue certificates of origin or phytosanitary certificates, or change a sealed filing.",
      },
    };
  }

  /**
   * The destination-currency view of the filing: the active rate, its source, and the
   * customs settlement in USD and the destination currency. Public data only.
   *
   * :return: Plain JSON.
   */
  fxState() {
    const computed = CustomsEngine.compute(this.filing);
    const settlement = CustomsEngine.settlement(computed, this.filing.destination, FxRates.current);
    return {
      currency: settlement.currency,
      rateFromUsd: settlement.rateFromUsd,
      source: settlement.source,
      label: settlement.label,
      date: settlement.date,
      provider: settlement.provider,
      note: settlement.note,
      importDuties: settlement.importDuties,
      importVat: settlement.importVat,
      customsSettlement: settlement.customsSettlement,
      exporterPays: this.filing.freightQuote ? settlement.totalPayable : null,
    };
  }

  /**
   * The freight quote as shown on the page.
   *
   * :param quote: A parsed quote.
   * :return: Plain JSON.
   */
  publicQuote(quote) {
    const profile = CustomsEngine.profile(this.filing.lines);
    const problems = CustomsEngine.quoteProblems(quote, this.filing.destination, profile, this.today().iso);
    // A sealed filing keeps what its manifest says, whatever this session learns later.
    const manifest = this.sealed?.manifest;
    const provenance = manifest?.freightQuoteToken === quote.token ? manifest.freightQuoteProvenance : this.quoteProvenance(quote.token);
    return {
      quoteId: quote.quoteId,
      source: this.filing.quoteSource,
      provenance: { ...provenance },
      lane: `${quote.originPort} → ${quote.destinationPort}`,
      mode: quote.mode,
      equipment: quote.mode === "AIR" ? `${quote.chargeableKg} kg chargeable` : `${quote.containers} × ${quote.equipment}`,
      carrier: quote.carrier,
      originCharges: CustomsEngine.usd(quote.originChargesCents),
      mainFreight: CustomsEngine.usd(quote.mainFreightCents),
      destinationCharges: CustomsEngine.usd(quote.destinationChargesCents),
      total: CustomsEngine.usd(quote.totalCents),
      transitDays: quote.transitDays,
      congestionBufferDays: quote.congestionBufferDays,
      validUntil: quote.validUntil,
      fitsFiling: problems.length === 0,
      problems: problems,
    };
  }

  /**
   * Look up the HS code, duty rates, documents and fees for one SKU on a lane.
   * Changes nothing.
   *
   * :param args: {sku, destination?, quantity?}.
   * :return: The classification, or a refusal.
   */
  classifyAndCalculateDuties(args) {
    const destination = args.destination || this.filing.destination;
    const quantity = args.quantity === undefined ? 1 : args.quantity;
    return CustomsEngine.classify(args.sku, destination, quantity, args.claimPreference !== false, FxRates.current);
  }

  /**
   * Add, change or remove cargo lines and change the lane, Incoterm or freight quote.
   *
   * :param args: {lines?, destination?, incoterm?, claimPreference?, freightQuoteToken?,
   *   clearFreightQuote?, quoteSource?}.
   * :return: {ok: true, version, changes, state} or a refusal.
   */
  addOrUpdateCargo(args) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    if (this.sealed) {
      return { ok: false, reason: `Filing ${this.sealed.certificate.filingId} is sealed. Start a new filing on the page to change cargo.`, field: "status" };
    }
    const changes = [];
    const lines = this.filing.lines.map(line => ({ ...line }));
    const seen = new Set();
    for (const line of args.lines || []) {
      if (!CustomsData.sku(line.sku)) {
        return { ok: false, reason: `Unknown SKU ${line.sku}.`, field: "lines" };
      }
      if (seen.has(line.sku)) {
        return { ok: false, reason: `${line.sku} is listed twice. Give each SKU once with its total quantity.`, field: "lines" };
      }
      seen.add(line.sku);
      if (!Number.isInteger(line.quantity) || line.quantity < 0 || line.quantity > ClearanceDesk.MAX_QUANTITY) {
        return { ok: false, reason: `The quantity for ${line.sku} must be a whole number from 0 to ${ClearanceDesk.MAX_QUANTITY}.`, field: "lines" };
      }
      const index = lines.findIndex(existing => existing.sku === line.sku);
      if (line.quantity === 0) {
        if (index >= 0) {
          lines.splice(index, 1);
          changes.push(`removed ${line.sku}`);
        }
      } else if (index >= 0) {
        if (lines[index].quantity !== line.quantity) {
          changes.push(`${line.sku} set to ${line.quantity}`);
        }
        lines[index].quantity = line.quantity;
      } else {
        lines.push({ sku: line.sku, quantity: line.quantity });
        changes.push(`added ${line.quantity} × ${line.sku}`);
      }
    }
    if (lines.length > ClearanceDesk.MAX_LINES) {
      return { ok: false, reason: `A filing holds at most ${ClearanceDesk.MAX_LINES} lines.`, field: "lines" };
    }
    const profile = CustomsEngine.profile(lines);
    if (!profile.ok) {
      return profile;
    }
    const destination = args.destination === undefined ? this.filing.destination : args.destination;
    if (!CustomsData.DESTINATIONS[destination]) {
      return { ok: false, reason: `Unknown destination ${destination}.`, field: "destination" };
    }
    const incoterm = args.incoterm === undefined ? this.filing.incoterm : args.incoterm;
    if (!CustomsData.INCOTERMS[incoterm]) {
      return { ok: false, reason: `PortDesk files FOB, CIF or DDP, not ${incoterm}.`, field: "incoterm" };
    }
    let quote = this.filing.freightQuote;
    let quoteSource = this.filing.quoteSource;
    if (args.clearFreightQuote) {
      quote = null;
      quoteSource = null;
      changes.push("freight quote removed");
    }
    if (args.freightQuoteToken !== undefined) {
      const parsed = CustomsEngine.parseQuoteToken(args.freightQuoteToken);
      if (!parsed.ok) {
        return parsed;
      }
      const problems = CustomsEngine.quoteProblems(parsed.quote, destination, profile, this.today().iso);
      if (problems.length) {
        return { ok: false, reason: problems.join(" "), field: "freightQuoteToken" };
      }
      quote = parsed.quote;
      quoteSource = args.quoteSource || "assistant";
      changes.push(`freight quote ${quote.quoteId} attached · ${this.quoteProvenance(quote.token).label}`);
    }
    if (destination !== this.filing.destination) {
      changes.push(`destination ${destination}`);
    }
    if (incoterm !== this.filing.incoterm) {
      changes.push(`Incoterm ${incoterm}`);
    }
    if (args.claimPreference !== undefined && args.claimPreference !== this.filing.claimPreference) {
      changes.push(args.claimPreference ? "claims agreement rates" : "files at MFN rates");
    }
    this.filing = {
      destination: destination,
      incoterm: incoterm,
      claimPreference: args.claimPreference === undefined ? this.filing.claimPreference : args.claimPreference,
      lines: lines,
      freightQuote: quote,
      quoteSource: quoteSource,
    };
    this.lastPreview = null;
    this.changed();
    return { ok: true, version: this.version, changes: changes.length ? changes : ["nothing changed"], state: this.getExportState() };
  }

  /**
   * Mark a document as on file. Page only: the assistant cannot attest documents.
   *
   * :param id: A document id from documents().
   * :param onFile: True to mark it on file.
   * :return: {ok} or a refusal.
   */
  attestDocument(id, onFile) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    if (this.sealed) {
      return { ok: false, reason: "This filing is sealed.", field: "status" };
    }
    if (!this.documents().some(doc => doc.id === id)) {
      return { ok: false, reason: `This filing does not need ${id}.`, field: "documents" };
    }
    if (onFile) {
      this.attested.add(id);
    } else {
      this.attested.delete(id);
    }
    this.lastPreview = null;
    this.changed();
    return { ok: true, version: this.version };
  }

  /**
   * Change private vault values. Page only.
   *
   * :param changes: See ConfidentialVault.update.
   * :return: {ok} or a refusal.
   */
  updateVault(changes) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    const result = this.vault.update(changes);
    if (result.ok) {
      this.lastPreview = null;
      this.changed();
    }
    return result;
  }

  /**
   * Start a new draft filing. Page only.
   *
   * :return: {ok, version}.
   */
  startNewFiling() {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    this.loadDraft(ClearanceDesk.SEED);
    this.changed();
    return { ok: true, version: this.version };
  }

  /**
   * Load one of the export lanes as a new draft filing. Page only.
   *
   * :param id: A corridor id from CustomsData.CORRIDORS.
   * :return: {ok, version} or a refusal.
   */
  loadCorridor(id) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    const corridor = CustomsData.CORRIDORS.find(entry => entry.id === id);
    if (!corridor) {
      return { ok: false, reason: `Unknown export lane ${id}.`, field: "corridor" };
    }
    this.loadDraft(corridor.draft);
    this.changed();
    return { ok: true, version: this.version };
  }

  /**
   * The export lane whose draft the filing still matches, or null once it is edited.
   *
   * :return: A corridor id, or null.
   */
  activeCorridor(mode = this.filing.freightQuote?.mode) {
    if (mode === "AIR") {
      return null; // All presets depart from Cat Lai by sea.
    }
    const { destination, incoterm, claimPreference, lines } = this.filing;
    const same = draft => draft.destination === destination && draft.incoterm === incoterm && draft.claimPreference === claimPreference
      && draft.lines.length === lines.length
      && draft.lines.every(line => lines.some(other => other.sku === line.sku && other.quantity === line.quantity));
    return CustomsData.CORRIDORS.find(entry => same(entry.draft))?.id || null;
  }

  /**
   * Check the filing before sealing. Changes nothing. Computes duties, fees, VAT, freight
   * and insurance, checks the quote and the documents, and runs the private margin check.
   *
   * :param options: {ignoreHold: true when the approver releases or receives the filing}.
   * :return: {ok, ready, reason?, version, totalPayableUsd, ...} with the margin figures
   *   only in sly_data, which the runtime keeps away from the model.
   */
  previewClearanceFiling({ ignoreHold = false } = {}) {
    const blockers = [];
    if (this.sealed) {
      return { ok: false, ready: false, reason: `Filing ${this.sealed.certificate.filingId} is already sealed.`, version: this.version };
    }
    if (!this.filing.lines.length) {
      blockers.push("The manifest has no cargo lines.");
    }
    const profile = CustomsEngine.profile(this.filing.lines);
    if (!profile.ok) {
      blockers.push(profile.reason);
    }
    const quote = this.filing.freightQuote;
    if (!quote) {
      blockers.push("No freight quote is attached. Ask HarborQuote for one.");
    } else {
      blockers.push(...CustomsEngine.quoteProblems(quote, this.filing.destination, profile, this.today().iso));
    }
    const documents = this.documents();
    const missing = documents.filter(doc => !doc.onFile);
    if (missing.length) {
      blockers.push(`Documents not marked on file: ${missing.map(doc => doc.title).join("; ")}. Only a person can mark them, on the page.`);
    }
    if (!ignoreHold && this.onHold()) {
      blockers.push(this.holdReason());
    }
    const computed = CustomsEngine.compute(this.filing);
    const margin = CustomsEngine.marginCheck(this.filing, computed, this.vault.values);
    const roundsToFloor = margin.status === "warn" && margin.marginBp === margin.floorBp;
    const lane = CustomsData.DESTINATIONS[this.filing.destination];
    const preview = {
      ok: blockers.length === 0,
      ready: blockers.length === 0,
      version: this.version,
      destination: `${lane.name} via ${this.lane().destination}`,
      incoterm: this.filing.incoterm,
      valuationBasis: lane.basis,
      lines: computed.lines.map(line => ({ sku: line.sku, hsCode: line.hsCode, quantity: line.quantity, customsValue: line.customsValue, rate: `${line.rate} (${line.rateBasis})`, duty: line.duty })),
      goodsValue: computed.goodsValue,
      importDuties: computed.duties,
      customsFees: computed.feeLines.map(fee => `${fee.name} ${fee.amount}`),
      importVat: computed.importVat,
      freight: quote ? CustomsEngine.usd(quote.totalCents) : null,
      freightProvenance: quote ? this.quoteProvenance(quote.token).label : null,
      breakdown: computed.breakdown.map(row => ({ item: row.item, amount: row.amount, paidBy: row.paidBy })),
      totalPayable: computed.totalPayable,
      totalPayableUsd: computed.totalPayableUsd,
      documentsOnFile: `${documents.length - missing.length} of ${documents.length}`,
      marginGuardrail: margin.status,
      marginGuardrailPass: margin.status === "pass",
      marginNote: margin.status === "pass"
        ? "The private margin check passed. The figures stay in this browser."
        : "The private margin check is below the exporter's floor. Sealing needs acknowledgeMarginWarning. The figures stay in this browser.",
      sly_data: {
        private_margin_check: `Gross margin ${roundsToFloor ? "just under " : ""}${CustomsEngine.pct(margin.marginBp)} against a floor of ${CustomsEngine.pct(margin.floorBp)} (${margin.status}).`,
      },
    };
    if (blockers.length) {
      preview.reason = blockers.join(" ");
      preview.blockers = blockers;
    }
    this.lastPreview = { version: this.version, computed, margin, ready: preview.ready };
    return preview;
  }

  /**
   * The check seal_customs_filing runs first, also used by the confirmation dialog.
   * Changes nothing.
   *
   * :param args: {expectedVersion, expectedTotalPayableUsd, declarantName, acknowledgeMarginWarning?}.
   * :param options: {forSubmission: true to submit for approval, releasedByApprover: true
   *   when the approver seals}. A hold blocks every other seal. Page only.
   * :return: {ok: true, preview, declarant, expectedVersion, expectedTotalPayableCents} or a
   *   refusal.
   */
  checkSeal(args, { forSubmission = false, releasedByApprover = false } = {}) {
    const declarant = typeof args.declarantName === "string" ? args.declarantName.replace(InjectionGuard.INVISIBLE, "").trim().replace(/\s+/g, " ") : "";
    if (declarant.length < 2 || declarant.length > 80) {
      return { ok: false, reason: "Give the declarant's full name (2 to 80 characters).", field: "declarantName" };
    }
    if (SlyGuard.privateValue(declarant, SlyGuard.ledger(this))) {
      return { ok: false, reason: "The declarant name contains a private ledger value. Remove it before continuing.", field: "declarantName" };
    }
    if (this.sealing) {
      return this.sealingRefusal();
    }
    const released = forSubmission || releasedByApprover;
    if (!released && !this.sealed && this.onHold()) {
      return { ok: false, reason: this.holdReason(), field: "complianceReview" };
    }
    if (args.expectedVersion !== this.version) {
      return { ok: false, reason: `The filing changed: it is at version ${this.version}, not ${args.expectedVersion}. Preview it again and pass the new version and total.`, field: "expectedVersion" };
    }
    const preview = this.previewClearanceFiling({ ignoreHold: released });
    if (!preview.ok) {
      return { ok: false, reason: preview.reason, field: "filing" };
    }
    const expectedTotalPayableCents = Math.round(Number(args.expectedTotalPayableUsd) * 100);
    if (expectedTotalPayableCents !== Math.round(preview.totalPayableUsd * 100)) {
      return { ok: false, reason: `The total payable is ${preview.totalPayable}, not ${CustomsEngine.usd(expectedTotalPayableCents)}. Confirm the new total with the visitor first.`, field: "expectedTotalPayableUsd" };
    }
    if (preview.marginGuardrail !== "pass" && args.acknowledgeMarginWarning !== true) {
      return { ok: false, reason: "The private margin check is below the exporter's floor. Seal only if the visitor accepts that, with acknowledgeMarginWarning true.", field: "acknowledgeMarginWarning" };
    }
    // The confirmed version and total are copied, so the caller cannot change them later.
    return { ok: true, preview: preview, declarant: declarant, expectedVersion: args.expectedVersion, expectedTotalPayableCents };
  }

  /**
   * The public manifest that the seal covers.
   *
   * :param declarant: The declarant's name.
   * :param nonce: A random hex nonce for the tax ID commitment.
   * :return: Plain JSON.
   */
  sealedManifest(declarant, nonce) {
    const commitment = Digest.sha256Hex(`portdesk-tax-id-v1\n${this.vault.values.taxId}\n${nonce}`);
    return this.publicManifest(declarant, commitment);
  }

  // A draft drill uses the same public filing layout without reading the vault.
  publicManifest(declarant, taxIdCommitment) {
    const computed = CustomsEngine.compute(this.filing);
    const freightQuoteToken = this.filing.freightQuote?.token ?? null;
    return {
      schema: "portdesk-preclearance-v1",
      dataset: CustomsData.DATASET,
      exporter: CustomsData.EXPORTER.name,
      ...(taxIdCommitment === undefined ? {} : { exporterTaxIdCommitment: taxIdCommitment }),
      declarant: declarant,
      lane: { ...this.lane(), country: this.filing.destination },
      incoterm: this.filing.incoterm,
      claimPreference: this.filing.claimPreference,
      lines: computed.lines.map(line => ({ sku: line.sku, hsCode: line.hsCode, quantity: line.quantity, customsValueCents: line.goodsValueCents, dutyCents: line.dutyCents })),
      freightQuoteToken,
      freightQuoteProvenance: this.quoteProvenance(freightQuoteToken),
      documents: this.documents().map(doc => doc.id),
      totals: { goodsValueCents: computed.goodsValueCents, dutiesCents: computed.dutiesCents, feesCents: computed.feesCents, importVatCents: computed.importVatCents, totalPayableCents: computed.totalPayableCents, totalPayable: computed.totalPayable },
    };
  }

  /**
   * Seal the filing: check it again, then sign a Pre-Clearance Certificate with ECDSA
   * P-256 over the manifest's SHA-256 digest. Cannot be undone.
   *
   * :param args: {expectedVersion, expectedTotalPayableUsd, declarantName, acknowledgeMarginWarning?}.
   * :param options: As for checkSeal; the seal_customs_filing action passes none.
   * :return: A promise of the receipt, or a refusal.
   */
  async sealCustomsFiling(args, options) {
    const check = this.checkSeal(args, options);
    if (!check.ok) {
      return check;
    }
    // Everything the seal covers is read here, before the first await. Making the key and
    // signing take time, and nothing that happens meanwhile may reach what gets signed.
    const nonceBytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(nonceBytes);
    const nonce = Array.from(nonceBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const manifest = this.sealedManifest(check.declarant, nonce);
    const margin = this.lastPreview.margin;
    const taxId = this.vault.values.taxId;
    this.sealing = true;
    try {
      this.signingKey ||= await CustomsSeal.createKey(this.subtle);
      const certificate = await CustomsSeal.sign(manifest, this.signingKey, this.clock().toISOString(), this.subtle);
      const countersignature = options?.releasedByApprover
        ? await this.signDecision(certificate, "approved", options.approverNote, this.review.holds)
        : null;
      // Commit only the version and the total that were confirmed.
      if (this.version !== check.expectedVersion || manifest.totals.totalPayableCents !== check.expectedTotalPayableCents) {
        return { ok: false, reason: "The filing changed while it was being sealed, so nothing was sealed. Preview it again.", field: "expectedVersion" };
      }
      this.sealed = { certificate, manifest, margin, commitmentNonce: nonce };
      if (countersignature) {
        this.sealed.countersignature = countersignature;
        this.review = { ...this.review, status: "approved", submission: null };
      }
    } finally {
      this.sealing = false;
    }
    this.changed();
    const cert = this.sealed.certificate;
    return {
      ok: true,
      status: "sealed",
      filingId: cert.filingId,
      manifestDigest: cert.manifestDigest,
      signature: `${cert.signature.slice(0, 24)}…`,
      algorithm: "ECDSA P-256 with SHA-256 (Web Crypto, signed in this browser)",
      totalPayable: this.sealed.manifest.totals.totalPayable,
      signedAt: cert.signedAt,
      note: "This is the exporter's pre-clearance seal, not a customs authority decision. Verify it with the Verify button on the page.",
      version: this.version,
      sly_data: {
        private_seal_ledger: `Sealed for tax ID ${taxId} (private commitment nonce ${this.sealed.commitmentNonce}); margin check ${this.sealed.margin ? this.sealed.margin.status : "n/a"}.`,
      },
    };
  }

  /**
   * :return: True while a filing the approver held has not been approved.
   */
  onHold() {
    return this.review.holds.length > 0 && this.review.status !== "approved";
  }

  holdReason() {
    return `Held for inspection by the Compliance Approver: ${this.review.holds.at(-1).reason}. Only the approver can release it, so submit it for approval again.`;
  }

  /**
   * :return: The review as get_export_state reports it, or null before any review.
   */
  complianceSummary() {
    const { status, submission, holds } = this.review;
    if (status === "none") {
      return null;
    }
    const summary = { status, onHold: this.onHold() };
    if (status === "submitted") {
      Object.assign(summary, { submittedAt: submission.submittedAt, changedSinceSubmission: submission.version !== this.version });
    }
    if (status === "held") {
      Object.assign(summary, { reason: holds.at(-1).reason, decidedAt: holds.at(-1).decidedAt });
    }
    if (status === "approved") {
      summary.decidedAt = this.sealed?.countersignature?.decidedAt || null;
    }
    return summary;
  }

  /**
   * Send a complete draft to the compliance approver, as the declarant would sign it. The
   * same checks as sealing apply. Changes no cargo, so the version stands. Page only.
   *
   * :param args: As for sealCustomsFiling.
   * :return: {ok: true, version} or a refusal.
   */
  submitForApproval(args) {
    if (this.sealed) {
      return { ok: false, reason: "This filing is sealed. The Compliance Approver can countersign it as it is.", field: "status" };
    }
    const check = this.checkSeal(args, { forSubmission: true });
    if (!check.ok) {
      return check;
    }
    this.review = {
      ...this.review,
      status: "submitted",
      submission: {
        args: { expectedVersion: check.expectedVersion, expectedTotalPayableUsd: check.expectedTotalPayableCents / 100, declarantName: check.declarant, acknowledgeMarginWarning: args.acknowledgeMarginWarning === true },
        version: this.version,
        submittedAt: this.clock().toISOString(),
      },
    };
    this.lastPreview = null;
    this.notify();
    return { ok: true, version: this.version };
  }

  // An approver's words as recorded: no invisible characters, one line, and no private
  // value, which a blind approver never sees.
  approverText(value) {
    const text = String(value ?? "").replace(InjectionGuard.INVISIBLE, "").replace(/\s+/g, " ").trim().slice(0, 200);
    return SlyGuard.privateValue(text, SlyGuard.ledger(this))
      ? { ok: false, reason: "That text holds one of the exporter's private values, so it was not recorded.", field: "reason" }
      : { ok: true, text };
  }

  /**
   * Approve a submitted filing: seal it as the declarant submitted it, then countersign the
   * seal with the approver's own key. A sealed filing is countersigned as it stands. Page
   * only.
   *
   * :param options: {note}.
   * :return: A promise of {ok: true, decision, filingId, manifestDigest, decidedAt}, with
   *   no private value, or a refusal.
   */
  async approveFiling({ note = "" } = {}) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    const words = this.approverText(note);
    if (!words.ok) {
      return words;
    }
    if (this.sealed?.countersignature?.decision === "approved") {
      return { ok: false, reason: "This filing is already countersigned.", field: "status" };
    }
    if (!this.sealed) {
      const { status, submission } = this.review;
      if (status !== "submitted") {
        return { ok: false, reason: "Nothing has been submitted for approval.", field: "status" };
      }
      if (submission.version !== this.version) {
        return { ok: false, reason: `The filing changed after it was submitted (v${submission.version}, now v${this.version}). The declarant must submit it again.`, field: "expectedVersion" };
      }
      const receipt = await this.sealCustomsFiling(submission.args, { releasedByApprover: true, approverNote: words.text });
      if (!receipt.ok) {
        return receipt;
      }
      const { filingId, manifestDigest, decidedAt } = this.sealed.countersignature;
      return { ok: true, decision: "approved", filingId, manifestDigest, decidedAt };
    }
    const result = await this.countersign("approved", words.text, [...this.review.holds]);
    this.review = { ...this.review, status: "approved", submission: null };
    this.notify();
    return result;
  }

  /**
   * Hold a submitted or sealed filing for inspection. A held draft cannot be sealed until
   * the approver approves it; a held seal carries the signed hold. Page only.
   *
   * :param options: {reason: 3 to 200 characters}.
   * :return: A promise of {ok: true, decision: "held", ...} or a refusal.
   */
  async holdFiling({ reason } = {}) {
    if (this.sealing) {
      return this.sealingRefusal();
    }
    const words = this.approverText(reason);
    if (!words.ok) {
      return words;
    }
    if (words.text.length < 3) {
      return { ok: false, reason: "Give a reason for the hold.", field: "reason" };
    }
    const decidedAt = this.clock().toISOString();
    const earlier = [...this.review.holds];
    let result = { ok: true, decision: "held", decidedAt };
    if (this.sealed) {
      if (this.sealed.countersignature) {
        return { ok: false, reason: "A decision has already been recorded for this filing.", field: "status" };
      }
      result = await this.countersign("held", words.text, earlier, decidedAt);
    } else if (this.review.status !== "submitted") {
      return { ok: false, reason: "Nothing has been submitted for approval.", field: "status" };
    }
    this.review = { status: "held", submission: null, holds: [...earlier, { reason: words.text, decidedAt }] };
    this.lastPreview = null;
    this.notify();
    return result;
  }

  // Sign the approver's decision over the current seal. Changes are refused meanwhile, so
  // the seal cannot be replaced while it is being countersigned.
  async signDecision(certificate, decision, reason, earlierHolds, decidedAt = this.clock().toISOString()) {
    this.approverKey ||= await CustomsSeal.createKey(this.subtle);
    return CustomsSeal.countersign(certificate, { decision, reason, earlierHolds, decidedAt }, this.approverKey, this.subtle);
  }

  async countersign(decision, reason, earlierHolds, decidedAt = this.clock().toISOString()) {
    const sealed = this.sealed;
    this.sealing = true;
    try {
      sealed.countersignature = await this.signDecision(sealed.certificate, decision, reason, earlierHolds, decidedAt);
    } finally {
      this.sealing = false;
    }
    return { ok: true, decision, filingId: sealed.certificate.filingId, manifestDigest: sealed.certificate.manifestDigest, decidedAt };
  }

  /**
   * Verify the current seal against the sealed manifest. Page only.
   *
   * :return: A promise of {valid, reason}.
   */
  async verifySeal() {
    if (!this.sealed) {
      return { valid: false, reason: "Nothing is sealed yet." };
    }
    return CustomsSeal.verify(this.sealed.certificate, this.sealed.manifest, this.subtle);
  }
}

/**
 * Holds the one page object.
 */
export class App {
  static page = new ClearanceDesk({
    storage: typeof localStorage !== "undefined" ? localStorage : null,
    partnerPage: () => (typeof document !== "undefined" && document.getElementById?.("harborquote-link")?.href) || "http://localhost:8081/",
  });
}

// Every message this page posts to a partner is checked against this desk's private values.
SlyGuard.protect(App.page);

// Render only in a browser. Node tests import this module without a page.
if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  const { DeskView } = await import("./desk-view.js");
  DeskView.mount(App.page);
}
