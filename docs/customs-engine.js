// PortDesk's deterministic tariff engine: HS classification, duty and fee math, container
// cube math, the HarborQuote quote token, and the landed-cost totals by Incoterm.
// Every amount is an integer number of US cents; every rate is in basis points.
// No DOM and no private values here, so the bridge and the tests can import it.
import { CustomsData } from "./customs-data.js";
import { Digest } from "./digest.js";

/**
 * Pure functions over CustomsData. The page (app.js), the shared bridge read and the
 * tests call the same functions, so the assistant and the buttons follow one set of rules.
 */
export class CustomsEngine {
  // Equipment PortDesk uses for its own cube estimate: loadable volume and payload.
  static EQUIPMENT = {
    "20GP": { m3: 28, kg: 25000, label: "20′ dry" },
    "40HC": { m3: 68, kg: 26500, label: "40′ high-cube dry" },
    "40RF": { m3: 59, kg: 27700, label: "40′ reefer" },
  };

  // Air freight volumetric factor: 1 m³ counts as 167 kg (IATA 1:6000).
  static AIR_KG_PER_M3 = 167;

  /**
   * Format cents as US dollars, such as "$1,234.50".
   *
   * :param cents: An integer number of cents.
   * :return: The formatted amount.
   */
  static usd(cents) {
    const sign = cents < 0 ? "−" : "";
    const abs = Math.abs(Math.round(cents));
    const dollars = Math.floor(abs / 100).toLocaleString("en-US");
    return `${sign}$${dollars}.${String(abs % 100).padStart(2, "0")}`;
  }

  /**
   * Format basis points as a percent, such as "3.4%".
   *
   * :param bp: Basis points.
   * :return: The percent text.
   */
  static pct(bp) {
    return `${Number((bp / 100).toFixed(2))}%`;
  }

  /**
   * Apply basis points to an amount, rounded half up to the cent.
   *
   * :param cents: The base amount.
   * :param bp: The rate in basis points (fractions allowed).
   * :return: The result in cents.
   */
  static applyBp(cents, bp) {
    return Math.round((cents * bp) / 10000);
  }

  /**
   * Format an HS code as 0000.00.
   *
   * :param hs: Six digits.
   * :return: The dotted code.
   */
  static hsDotted(hs) {
    return `${hs.slice(0, 4)}.${hs.slice(4)}`;
  }

  /**
   * Classify one SKU for a destination and work out its duty on the goods value.
   *
   * :param skuId: A SKU id.
   * :param destination: A destination key.
   * :param quantity: Units, at least 1.
   * :param claimPreference: Whether to claim the agreement rate when it is lower.
   * :return: {ok: true, ...classification} or {ok: false, reason, field}.
   */
  static classify(skuId, destination, quantity = 1, claimPreference = true) {
    const sku = CustomsData.sku(skuId);
    if (!sku) {
      return { ok: false, reason: `Unknown SKU ${skuId}.`, field: "sku" };
    }
    const lane = CustomsData.DESTINATIONS[destination];
    if (!lane) {
      return { ok: false, reason: `Unknown destination ${destination}. Use US, EU, JP, SG or GB.`, field: "destination" };
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return { ok: false, reason: "Quantity must be a whole number of at least 1.", field: "quantity" };
    }
    const row = CustomsData.TARIFF[sku.hs][destination];
    const claims = claimPreference && CustomsData.prefersAgreement(sku, destination);
    const appliedBp = claims ? row.pref : row.mfn;
    const goodsCents = sku.unitPriceCents * quantity;
    const specificCents = row.specificCentsPerKg ? Math.round(row.specificCentsPerKg * sku.netKg * quantity) : 0;
    const vatBp = (sku.food ? lane.vatFood : lane.vatStandard) * 100;
    return {
      ok: true,
      sku: sku.id,
      name: sku.name,
      sector: CustomsData.SECTORS[sku.sector],
      hsCode: CustomsEngine.hsDotted(sku.hs),
      hsTitle: CustomsData.HS_TITLES[sku.hs],
      destination: destination,
      destinationName: lane.name,
      quantity: quantity,
      unit: sku.unit,
      mfnRate: CustomsEngine.pct(row.mfn),
      preferentialRate: lane.fta ? CustomsEngine.pct(row.pref) : null,
      agreement: lane.fta,
      claimsPreference: claims,
      appliedRate: CustomsEngine.pct(appliedBp),
      appliedRateBp: appliedBp,
      specificDuty: row.specificCentsPerKg ? `${row.specificCentsPerKg}¢ per net kg` : null,
      tariffNote: row.note || null,
      valuationBasis: lane.basis,
      goodsValue: CustomsEngine.usd(goodsCents),
      goodsValueCents: goodsCents,
      dutyOnGoodsValue: CustomsEngine.usd(CustomsEngine.applyBp(goodsCents, appliedBp) + specificCents),
      dutyOnGoodsValueCents: CustomsEngine.applyBp(goodsCents, appliedBp) + specificCents,
      dutyNote: lane.basis === "CIF"
        ? "Duty here is on the goods value only. The filing applies the rate to the CIF value, so freight and insurance add to it."
        : "US duty is assessed on the transaction (FOB) value.",
      importVatRate: CustomsEngine.pct(vatBp),
      importVatName: lane.vatName,
      customsFees: lane.fees === "us"
        ? `MPF ${CustomsData.US_FEES.mpfBp / 100}% of FOB value (min ${CustomsEngine.usd(CustomsData.US_FEES.mpfMinCents)}, max ${CustomsEngine.usd(CustomsData.US_FEES.mpfMaxCents)}); HMF ${CustomsData.US_FEES.hmfBp / 100}% on ocean entries`
        : "No separate customs processing fee",
      temperature: CustomsData.REGIMES[sku.regime],
      requiredDocuments: CustomsData.documentsFor(sku, destination, claimPreference).map(doc => doc.title),
      dataset: CustomsData.DATASET,
    };
  }

  /**
   * Describe the physical shipment: weight, volume, temperature regime and cargo class.
   *
   * :param lines: [{sku, quantity}].
   * :return: {ok: true, grossKg, netKg, volumeM3, regime, cargoClass, dangerous} or a refusal.
   */
  static profile(lines) {
    let grossKg = 0;
    let netKg = 0;
    let volume = 0;
    const regimes = new Set();
    let dangerous = false;
    for (const line of lines) {
      const sku = CustomsData.sku(line.sku);
      grossKg += sku.grossKg * line.quantity;
      netKg += sku.netKg * line.quantity;
      volume += sku.m3 * line.quantity;
      regimes.add(sku.regime);
      dangerous = dangerous || Boolean(sku.dangerous);
    }
    if (regimes.size > 1) {
      return { ok: false, reason: `One filing ships under one temperature regime, but these lines mix ${[...regimes].map(r => CustomsData.REGIMES[r]).join(" and ")}. File the others separately.`, field: "lines" };
    }
    const regime = regimes.size ? [...regimes][0] : "ambient";
    let cargoClass = "general";
    if (regime === "frozen" || regime === "chilled") {
      cargoClass = regime;
    } else if (dangerous) {
      cargoClass = "dangerous";
    }
    return {
      ok: true,
      grossKg: Math.round(grossKg),
      netKg: Math.round(netKg),
      volumeCm3: Math.round(volume * 100),
      volumeM3: Math.round(volume * 100) / 100,
      regime: regime,
      cargoClass: cargoClass,
      dangerous: dangerous,
    };
  }

  /**
   * PortDesk's own cube estimate: which equipment fits and how full it is.
   *
   * :param profile: A profile from profile().
   * :return: {equipment, count, volumeUse, weightUse, airChargeableKg}.
   */
  static cubePlan(profile) {
    const reefer = profile.cargoClass === "frozen" || profile.cargoClass === "chilled";
    let type = reefer ? "40RF" : "40HC";
    const small = CustomsEngine.EQUIPMENT["20GP"];
    if (!reefer && profile.volumeM3 <= small.m3 && profile.grossKg <= small.kg) {
      type = "20GP";
    }
    const box = CustomsEngine.EQUIPMENT[type];
    const count = Math.max(1, Math.ceil(profile.volumeM3 / box.m3), Math.ceil(profile.grossKg / box.kg));
    return {
      equipment: type,
      equipmentLabel: box.label,
      count: count,
      volumeUsePct: Math.round((profile.volumeM3 / (box.m3 * count)) * 1000) / 10,
      weightUsePct: Math.round((profile.grossKg / (box.kg * count)) * 1000) / 10,
      airChargeableKg: Math.max(profile.grossKg, Math.ceil(profile.volumeM3 * CustomsEngine.AIR_KG_PER_M3)),
    };
  }

  /**
   * Read a HarborQuote quote token and check its digest.
   *
   * The token is HQ1 and 17 dot-separated fields, then a 16-hex digest of everything
   * before it: origin, destination, mode, equipment, containers, cargo class, gross kg,
   * volume in hundredths of m³, chargeable kg, origin, main and destination charges in
   * cents, transit days, congestion buffer days, quote date, valid-until date (YYYYMMDD),
   * carrier code.
   *
   * :param token: The quote token.
   * :return: {ok: true, quote} or {ok: false, reason}.
   */
  static parseQuoteToken(token) {
    if (typeof token !== "string" || !token.startsWith("HQ1.")) {
      return { ok: false, reason: "That is not a HarborQuote quote token (it starts with HQ1.).", field: "freightQuoteToken" };
    }
    const parts = token.trim().split(".");
    if (parts.length !== 19) {
      return { ok: false, reason: "The quote token is incomplete. Copy it exactly as HarborQuote returned it.", field: "freightQuoteToken" };
    }
    const digest = parts.pop();
    const body = parts.join(".");
    if (Digest.quoteDigest(body) !== digest) {
      return { ok: false, reason: "The quote token's digest does not match its contents, so an amount was changed or mistyped. Ask HarborQuote for the quote again.", field: "freightQuoteToken" };
    }
    const [, originPort, destinationPort, mode, equipment, containers, cargoClass, grossKg, volumeCm3, chargeableKg, originCents, mainCents, destinationCents, transitDays, bufferDays, quotedOn, validUntil, carrier] = parts;
    const int = value => Number.parseInt(value, 10);
    const date = value => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    const quote = {
      token: token.trim(),
      digest: digest,
      quoteId: `HQ-${originPort}-${destinationPort}-${mode}-${digest.slice(0, 8).toUpperCase()}`,
      originPort, destinationPort, mode, equipment,
      containers: int(containers),
      cargoClass,
      grossKg: int(grossKg),
      volumeCm3: int(volumeCm3),
      chargeableKg: int(chargeableKg),
      originChargesCents: int(originCents),
      mainFreightCents: int(mainCents),
      destinationChargesCents: int(destinationCents),
      transitDays: int(transitDays),
      congestionBufferDays: int(bufferDays),
      quotedOn: date(quotedOn),
      validUntil: date(validUntil),
      carrier,
    };
    quote.totalCents = quote.originChargesCents + quote.mainFreightCents + quote.destinationChargesCents;
    return { ok: true, quote: quote };
  }

  /**
   * Check that a quote fits the filing: same lane, same cargo, still valid.
   *
   * :param quote: A parsed quote.
   * :param destination: The filing's destination key.
   * :param profile: The filing's shipment profile.
   * :param today: Today as YYYY-MM-DD.
   * :return: A list of problems, empty when the quote fits.
   */
  static quoteProblems(quote, destination, profile, today) {
    const problems = [];
    const lane = CustomsData.DESTINATIONS[destination];
    const isAir = quote.mode === "AIR";
    const origin = isAir ? CustomsData.EXPORTER.originAirport : CustomsData.EXPORTER.originPort;
    const target = isAir ? lane.airport : lane.port;
    if (quote.originPort !== origin || quote.destinationPort !== target) {
      problems.push(`The freight quote is for ${quote.originPort} → ${quote.destinationPort}, but this filing ships ${origin} → ${target}.`);
    }
    if (profile.ok && (quote.grossKg !== profile.grossKg || quote.volumeCm3 !== profile.volumeCm3)) {
      problems.push(`The freight quote covers ${quote.grossKg} kg and ${quote.volumeCm3 / 100} m³, but the cargo is now ${profile.grossKg} kg and ${profile.volumeM3} m³.`);
    }
    if (profile.ok && quote.cargoClass !== profile.cargoClass) {
      problems.push(`The freight quote is for ${quote.cargoClass} cargo, but this cargo is ${profile.cargoClass}.`);
    }
    if (quote.validUntil < today) {
      problems.push(`The freight quote expired on ${quote.validUntil}.`);
    }
    return problems;
  }

  /**
   * Work out the whole filing: duties line by line, fees, VAT, freight and insurance, and
   * what the exporter pays under the chosen Incoterm.
   *
   * :param filing: {destination, incoterm, claimPreference, lines, freightQuote}.
   * :return: The computed filing (public values only).
   */
  static compute(filing) {
    const lane = CustomsData.DESTINATIONS[filing.destination];
    const quote = filing.freightQuote;
    const goodsCents = filing.lines.reduce((sum, line) => sum + CustomsData.sku(line.sku).unitPriceCents * line.quantity, 0);
    const mainFreight = quote ? quote.mainFreightCents : 0;
    const insuranceBase = Math.round(((goodsCents + mainFreight) * CustomsData.INSURANCE_COVER_PCT) / 100);
    const insurance = quote ? CustomsEngine.applyBp(insuranceBase, CustomsData.INSURANCE_RATE_BP) : 0;
    const lines = [];
    let duties = 0;
    let vat = 0;
    for (const line of filing.lines) {
      const sku = CustomsData.sku(line.sku);
      const row = CustomsData.TARIFF[sku.hs][filing.destination];
      const claims = filing.claimPreference && CustomsData.prefersAgreement(sku, filing.destination);
      const rateBp = claims ? row.pref : row.mfn;
      const lineGoods = sku.unitPriceCents * line.quantity;
      // Freight and insurance are spread over the lines by value, as on a CIF invoice.
      const share = goodsCents ? lineGoods / goodsCents : 0;
      const cifValue = lineGoods + Math.round((mainFreight + insurance) * share);
      const customsValue = lane.basis === "CIF" ? cifValue : lineGoods;
      const specific = row.specificCentsPerKg ? Math.round(row.specificCentsPerKg * sku.netKg * line.quantity) : 0;
      const duty = CustomsEngine.applyBp(customsValue, rateBp) + specific;
      const vatBp = (sku.food ? lane.vatFood : lane.vatStandard) * 100;
      const lineVat = CustomsEngine.applyBp(cifValue + duty, vatBp);
      duties += duty;
      vat += lineVat;
      lines.push({
        sku: sku.id,
        name: sku.name,
        hsCode: CustomsEngine.hsDotted(sku.hs),
        quantity: line.quantity,
        unit: sku.unit,
        unitPrice: CustomsEngine.usd(sku.unitPriceCents),
        goodsValue: CustomsEngine.usd(lineGoods),
        goodsValueCents: lineGoods,
        customsValue: CustomsEngine.usd(customsValue),
        rate: CustomsEngine.pct(rateBp) + (specific ? ` + ${row.specificCentsPerKg}¢/kg` : ""),
        rateBasis: claims ? `${lane.fta} preferential` : "MFN",
        duty: CustomsEngine.usd(duty),
        dutyCents: duty,
        importVat: CustomsEngine.usd(lineVat),
        importVatCents: lineVat,
      });
    }
    let fees = 0;
    const feeLines = [];
    if (lane.fees === "us") {
      const f = CustomsData.US_FEES;
      const mpf = Math.min(f.mpfMaxCents, Math.max(f.mpfMinCents, CustomsEngine.applyBp(goodsCents, f.mpfBp)));
      fees += mpf;
      feeLines.push({ name: "Merchandise Processing Fee (MPF)", amount: CustomsEngine.usd(mpf), amountCents: mpf });
      if (!quote || quote.mode !== "AIR") {
        const hmf = CustomsEngine.applyBp(goodsCents, f.hmfBp);
        fees += hmf;
        feeLines.push({ name: "Harbor Maintenance Fee (HMF)", amount: CustomsEngine.usd(hmf), amountCents: hmf });
      }
    }
    const origin = (quote ? quote.originChargesCents : 0) + CustomsData.EXPORT_FILING_FEE_CENTS;
    const destinationCharges = quote ? quote.destinationChargesCents : 0;
    const fob = origin;
    const cif = fob + mainFreight + insurance;
    const ddp = cif + destinationCharges + duties + fees + vat + CustomsData.DDP_BROKERAGE_CENTS;
    const payable = { FOB: fob, CIF: cif, DDP: ddp }[filing.incoterm];
    const breakdown = [
      { item: "Export customs filing (VNACCS e-declaration)", amountCents: CustomsData.EXPORT_FILING_FEE_CENTS, paidBy: "exporter" },
      { item: "Origin charges (terminal handling, B/L)", amountCents: quote ? quote.originChargesCents : 0, paidBy: "exporter" },
      { item: "Main freight", amountCents: mainFreight, paidBy: filing.incoterm === "FOB" ? "buyer" : "exporter" },
      { item: "Cargo insurance (110% cover)", amountCents: insurance, paidBy: filing.incoterm === "FOB" ? "buyer" : "exporter" },
      { item: "Destination charges", amountCents: destinationCharges, paidBy: filing.incoterm === "DDP" ? "exporter" : "buyer" },
      { item: "Import duties", amountCents: duties, paidBy: filing.incoterm === "DDP" ? "exporter" : "buyer" },
      { item: "Customs fees", amountCents: fees, paidBy: filing.incoterm === "DDP" ? "exporter" : "buyer" },
      { item: lane.vatName === "none (no federal VAT)" ? "Import VAT (none)" : lane.vatName, amountCents: vat, paidBy: filing.incoterm === "DDP" ? "exporter" : "buyer" },
      { item: "Destination customs brokerage (estimate)", amountCents: filing.incoterm === "DDP" ? CustomsData.DDP_BROKERAGE_CENTS : 0, paidBy: filing.incoterm === "DDP" ? "exporter" : "buyer" },
    ].map(row => ({ ...row, amount: CustomsEngine.usd(row.amountCents) }));
    return {
      goodsValueCents: goodsCents,
      goodsValue: CustomsEngine.usd(goodsCents),
      mainFreightCents: mainFreight,
      insuranceCents: insurance,
      dutiesCents: duties,
      duties: CustomsEngine.usd(duties),
      feesCents: fees,
      feeLines: feeLines,
      importVatCents: vat,
      importVat: CustomsEngine.usd(vat),
      landedCostCents: goodsCents + mainFreight + insurance + destinationCharges + duties + fees + vat + CustomsData.DDP_BROKERAGE_CENTS + origin,
      exporterBorneCents: payable,
      totalPayableCents: payable,
      totalPayableUsd: payable / 100,
      totalPayable: CustomsEngine.usd(payable),
      breakdown: breakdown,
      lines: lines,
    };
  }

  /**
   * The documents the filing needs, merged by id, with the lines that need each.
   *
   * :param filing: {destination, claimPreference, lines}.
   * :return: [{id, title, reasons}].
   */
  static documents(filing) {
    const merged = new Map();
    const always = [
      { id: "invoice", title: "Commercial invoice & packing list", reason: "every export filing" },
    ];
    for (const doc of always) {
      merged.set(doc.id, { id: doc.id, title: doc.title, reasons: [doc.reason] });
    }
    for (const line of filing.lines) {
      for (const doc of CustomsData.documentsFor(CustomsData.sku(line.sku), filing.destination, filing.claimPreference)) {
        if (!merged.has(doc.id)) {
          merged.set(doc.id, { id: doc.id, title: doc.title, reasons: [] });
        }
        merged.get(doc.id).reasons.push(doc.reason);
      }
    }
    return [...merged.values()];
  }

  /**
   * The private margin check: gross margin after the exporter's own costs, against the
   * floor. Runs only in the page; callers get pass or warn, never the cost figures.
   *
   * :param filing: The filing.
   * :param computed: The result of compute().
   * :param vault: {unitCostCents: {sku: cents}, minMarginBp}.
   * :return: {status: "pass"|"warn", marginBp, floorBp}.
   */
  static marginCheck(filing, computed, vault) {
    let cogs = 0;
    for (const line of filing.lines) {
      cogs += (vault.unitCostCents[line.sku] || 0) * line.quantity;
    }
    const revenue = computed.goodsValueCents;
    const marginCents = revenue - cogs - computed.exporterBorneCents;
    const marginBp = revenue ? Math.round((marginCents / revenue) * 10000) : 0;
    return {
      status: marginBp >= vault.minMarginBp ? "pass" : "warn",
      marginBp: marginBp,
      floorBp: vault.minMarginBp,
    };
  }
}
