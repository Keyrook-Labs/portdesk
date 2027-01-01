// PortDesk's deterministic tariff engine: HS classification, duty and fee math, container
// cube math, the HarborQuote quote token, and the landed-cost totals by Incoterm.
// Every amount is an integer number of US cents; every rate is in basis points.
// No DOM and no private values here, so the bridge and the tests can import it.
import { CustomsData } from "./customs-data.js";
import { Digest } from "./digest.js";
import { FxRates } from "./fx-rates.js";

/**
 * Pure functions over CustomsData. The page (app.js), the shared bridge read and the
 * tests call the same functions, so the assistant and the buttons follow one set of rules.
 */
export class CustomsEngine {
  // Equipment PortDesk uses for its own cube estimate: usable volume and max payload.
  // HarborQuote's tariff sheet uses the same figures.
  static EQUIPMENT = {
    "20GP": { m3: 28, kg: 25000, label: "20′ dry" },
    "40HC": { m3: 68, kg: 26500, label: "40′ high-cube dry" },
    "40RF": { m3: 58.9, kg: 26500, label: "40′ reefer" },
  };

  // Air freight volumetric factor: 1 m³ counts as 167 kg (IATA 1:6000).
  static AIR_KG_PER_M3 = 167;

  // A quote token that this page session did not receive over HarborQuote's action bridge.
  static EXTERNAL_QUOTE = "Format & Digest Checked (external/manual token — not fetched via live bridge in this session)";

  // The HQ1 token grammar, field by field, as HarborQuote writes it (peer/freight-engine.js).
  // The digest is unkeyed, so anyone can recompute it. These rules stop a re-digested token
  // from bringing a negative, fractional, non-numeric or absurd amount, or an impossible
  // date, into a filing that gets signed. A count is a plain non-negative integer with no
  // leading zero and at most 9 digits, so the digested text and the parsed value agree.
  static QUOTE_COUNT = /^(?:0|[1-9]\d{0,8})$/;
  static QUOTE_FIELDS = Object.freeze([
    ["version", /^HQ1$/],
    ["origin port", /^[A-Z]{3}(?:[A-Z]{2})?$/],
    ["destination port", /^[A-Z]{3}(?:[A-Z]{2})?$/],
    ["mode", /^(?:FCL|LCL|AIR)$/],
    ["equipment", /^(?:20GP|40HC|40RF|LCL|AWB)$/],
    ["containers", CustomsEngine.QUOTE_COUNT],
    ["cargo class", /^(?:general|dangerous|chilled|frozen)$/],
    ["gross kg", CustomsEngine.QUOTE_COUNT],
    ["volume", CustomsEngine.QUOTE_COUNT],
    ["chargeable kg", CustomsEngine.QUOTE_COUNT],
    ["origin charges", CustomsEngine.QUOTE_COUNT],
    // Every HarborQuote quote charges main freight; $0 would understate a CIF customs value.
    ["main freight", /^[1-9]\d{0,8}$/],
    ["destination charges", CustomsEngine.QUOTE_COUNT],
    ["transit days", CustomsEngine.QUOTE_COUNT],
    ["congestion buffer days", CustomsEngine.QUOTE_COUNT],
    ["quote date", /^\d{8}$/],
    ["valid-until date", /^\d{8}$/],
    ["carrier", /^[A-Z]{2,4}$/],
  ]);

  // Which equipment each mode ships in. FCL needs at least one container; LCL and air none.
  static QUOTE_EQUIPMENT = Object.freeze({ FCL: ["20GP", "40HC", "40RF"], LCL: ["LCL"], AIR: ["AWB"] });

  // HarborQuote's quotes hold for 7 days. No quote is accepted for longer than a month.
  static QUOTE_MAX_VALID_DAYS = 31;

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
   * :param fxSnapshot: An FxRates snapshot; when given, adds the destination-currency duty.
   * :return: {ok: true, ...classification} or {ok: false, reason, field}.
   */
  static classify(skuId, destination, quantity = 1, claimPreference = true, fxSnapshot = null) {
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
    const dutyCents = CustomsEngine.applyBp(goodsCents, appliedBp) + specificCents;
    const fx = fxSnapshot ? FxRates.describe(destination, fxSnapshot) : null;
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
      ...(fx ? {
        settlement: {
          ...fx,
          goodsValue: FxRates.money(goodsCents, fx.currency, fxSnapshot),
          dutyOnGoodsValue: FxRates.money(dutyCents, fx.currency, fxSnapshot),
        },
      } : {}),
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
    // Compare volumes in hundredths of m³, so an exact multiple of 58.9 never rounds up.
    const count = Math.max(1, Math.ceil(Math.round(profile.volumeM3 * 100) / Math.round(box.m3 * 100)), Math.ceil(profile.grossKg / box.kg));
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
   * The load on one box of the planned type: payload and cube used, what overflows, and
   * how many boxes the cargo needs. Temperature-controlled cargo plans 40′ reefers.
   *
   * :param profile: {grossKg, volumeM3, cargoClass}, such as a profile from profile().
   * :return: {equipment, containers, grossKg, maxPayloadKg, payloadPct, overPayload,
   *   volumeM3, usableM3, cubePct, overCube, splitPayloadPct, splitCubePct, ...}.
   */
  static containerLoad(profile) {
    const plan = CustomsEngine.cubePlan(profile);
    const box = CustomsEngine.EQUIPMENT[plan.equipment];
    // A load just over a limit shows 101%, never a full 100%.
    const percent = (value, limit) => {
      const rounded = Math.round((value / limit) * 100);
      return value > limit ? Math.max(101, rounded) : rounded;
    };
    return {
      equipment: plan.equipment,
      equipmentLabel: plan.equipmentLabel,
      containers: plan.count,
      grossKg: profile.grossKg,
      maxPayloadKg: box.kg,
      payloadPct: percent(profile.grossKg, box.kg),
      overPayload: profile.grossKg > box.kg,
      volumeM3: profile.volumeM3,
      usableM3: box.m3,
      cubePct: percent(profile.volumeM3, box.m3),
      overCube: profile.volumeM3 > box.m3,
      splitPayloadPct: Math.round((profile.grossKg / (box.kg * plan.count)) * 100),
      splitCubePct: Math.round((profile.volumeM3 / (box.m3 * plan.count)) * 100),
    };
  }

  /**
   * Say where a quote token came from. The HQ1 digest is an unkeyed checksum, not the
   * issuer's signature: it catches a changed or mistyped token, but anyone can recompute it.
   * Only a token that arrived over HarborQuote's action bridge is Bridge-Verified.
   *
   * :param receipt: {origin, receivedAt, action} of that bridge reply, or undefined.
   * :return: {status: "bridge-verified" or "format-digest-checked", label, origin?,
   *   receivedAt?, action?}.
   */
  static quoteProvenance(receipt) {
    if (!receipt) {
      return { status: "format-digest-checked", label: CustomsEngine.EXTERNAL_QUOTE };
    }
    const { origin, receivedAt, action } = receipt;
    return { status: "bridge-verified", label: `Bridge-Verified (${origin})`, origin, receivedAt, action };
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
    const malformed = CustomsEngine.QUOTE_FIELDS.find(([, rule], index) => !rule.test(parts[index]));
    if (malformed) {
      return { ok: false, reason: `The quote token's ${malformed[0]} field is not in HarborQuote's format, so PortDesk will not file it. Ask HarborQuote for the quote again.`, field: "freightQuoteToken" };
    }
    const [, originPort, destinationPort, mode, equipment, containers, cargoClass, grossKg, volumeCm3, chargeableKg, originCents, mainCents, destinationCents, transitDays, bufferDays, quotedOn, validUntil, carrier] = parts;
    const int = value => Number.parseInt(value, 10);
    const date = value => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    const fcl = mode === "FCL";
    if (!CustomsEngine.QUOTE_EQUIPMENT[mode].includes(equipment) || (int(containers) > 0) !== fcl) {
      return { ok: false, reason: `The quote token ships ${mode} in ${int(containers)} × ${equipment}, which HarborQuote never quotes. Ask HarborQuote for the quote again.`, field: "freightQuoteToken" };
    }
    const quotedDay = CustomsEngine.dayNumber(quotedOn);
    const validDay = CustomsEngine.dayNumber(validUntil);
    if (quotedDay === null || validDay === null || validDay < quotedDay || validDay - quotedDay > CustomsEngine.QUOTE_MAX_VALID_DAYS) {
      return { ok: false, reason: `The quote token's dates (${date(quotedOn)} to ${date(validUntil)}) are not a real validity window of at most ${CustomsEngine.QUOTE_MAX_VALID_DAYS} days. Ask HarborQuote for the quote again.`, field: "freightQuoteToken" };
    }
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
   * A YYYYMMDD calendar date as a day count, for validity windows.
   *
   * :param compact: Eight digits, such as 20270107.
   * :return: Days since 1970-01-01, or null when no such date exists (20270231).
   */
  static dayNumber(compact) {
    const [year, month, day] = [compact.slice(0, 4), compact.slice(4, 6), compact.slice(6, 8)].map(Number);
    const time = Date.UTC(year, month - 1, day);
    const back = new Date(time);
    return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? time / 86400000 : null;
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
    if (quote.quotedOn > today) {
      problems.push(`The freight quote is dated ${quote.quotedOn}, after today, so HarborQuote did not issue it yet.`);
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
   * An amount in USD and, off the US lane, in the destination currency:
   * "$21,340.00 USD · €19,846.20 EUR".
   *
   * :param cents: US cents.
   * :param destination: A destination key.
   * :param snapshot: An FxRates snapshot.
   * :return: The text.
   */
  static dual(cents, destination, snapshot = FxRates.current) {
    const currency = FxRates.CURRENCY_BY_DESTINATION[destination] || "USD";
    const usd = `${CustomsEngine.usd(cents)} USD`;
    return currency === "USD" ? usd : `${usd} · ${FxRates.money(cents, currency, snapshot)}`;
  }

  /**
   * What the destination's customs settles, in USD and the destination currency.
   *
   * :param computed: The result of compute().
   * :param destination: A destination key.
   * :param snapshot: An FxRates snapshot.
   * :return: The FX facts plus duties, fees, import VAT, their sum and the landed cost.
   */
  static settlement(computed, destination, snapshot = FxRates.current) {
    const fx = FxRates.describe(destination, snapshot);
    const customsCents = computed.dutiesCents + computed.feesCents + computed.importVatCents;
    const both = cents => CustomsEngine.dual(cents, destination, snapshot);
    return {
      ...fx,
      importDuties: both(computed.dutiesCents),
      importVat: both(computed.importVatCents),
      customsSettlement: both(customsCents),
      customsSettlementLocalMinor: FxRates.convert(customsCents, fx.currency, snapshot),
      totalPayable: both(computed.totalPayableCents),
      landedCost: both(computed.landedCostCents),
    };
  }

  /**
   * The same cargo under FOB, CIF and DDP side by side: what the exporter pays, what the
   * buyer pays on top of the invoice, and the total landed cost (the same in each).
   *
   * :param filing: {destination, incoterm, claimPreference, lines, freightQuote}.
   * :return: [{incoterm, active, exporterPaysCents, buyerPaysCents, landedCostCents, ...}].
   */
  static incotermMatrix(filing) {
    return ["FOB", "CIF", "DDP"].map(term => {
      const computed = CustomsEngine.compute({ ...filing, incoterm: term });
      const buyer = computed.landedCostCents - computed.goodsValueCents - computed.exporterBorneCents;
      return {
        incoterm: term,
        active: term === filing.incoterm,
        goodsValueCents: computed.goodsValueCents,
        exporterPaysCents: computed.exporterBorneCents,
        exporterPays: CustomsEngine.usd(computed.exporterBorneCents),
        buyerPaysCents: buyer,
        buyerPays: CustomsEngine.usd(buyer),
        landedCostCents: computed.landedCostCents,
        landedCost: CustomsEngine.usd(computed.landedCostCents),
      };
    });
  }

  /**
   * What claiming the trade-agreement rate saves against MFN on this filing.
   *
   * :param filing: {destination, claimPreference, lines, freightQuote, ...}.
   * :return: {applies, agreement, claimed, dutySavingsCents, vatSavingsCents, mfnRates, text}.
   */
  static ftaSavings(filing) {
    const lane = CustomsData.DESTINATIONS[filing.destination];
    if (!lane.fta) {
      return { applies: false, agreement: null, claimed: false, dutySavingsCents: 0, vatSavingsCents: 0, mfnRates: [], text: `Vietnam has no trade agreement with the ${lane.dutyRegion}, so MFN rates apply and there is no certificate saving.` };
    }
    const mfn = CustomsEngine.compute({ ...filing, claimPreference: false });
    const pref = CustomsEngine.compute({ ...filing, claimPreference: true });
    const dutySavings = mfn.dutiesCents - pref.dutiesCents;
    const vatSavings = mfn.importVatCents - pref.importVatCents;
    const rates = [...new Set(filing.lines
      .map(line => CustomsData.sku(line.sku))
      .filter(sku => CustomsData.prefersAgreement(sku, filing.destination))
      .map(sku => CustomsData.TARIFF[sku.hs][filing.destination].mfn))].sort((a, b) => a - b);
    const mfnText = `MFN ${rates.map(bp => CustomsEngine.pct(bp)).join(" / ")}`;
    const claim = `${lane.fta} (${lane.originDocShort})`;
    let text;
    if (dutySavings <= 0) {
      text = `${lane.fta} saves nothing on these lines: they already enter the ${lane.dutyRegion} at 0% MFN.`;
    } else if (filing.claimPreference) {
      text = `Claiming ${claim} saves ${CustomsEngine.usd(dutySavings)} in ${lane.dutyRegion} import duties vs ${mfnText}.`;
    } else {
      text = `Claiming ${claim} would save ${CustomsEngine.usd(dutySavings)} in ${lane.dutyRegion} import duties vs ${mfnText}. This filing pays MFN.`;
    }
    return {
      applies: dutySavings > 0,
      agreement: lane.fta,
      originDocument: lane.originDoc,
      originDocumentShort: lane.originDocShort,
      dutyRegion: lane.dutyRegion,
      claimed: filing.claimPreference,
      dutySavingsCents: dutySavings,
      dutySavings: CustomsEngine.usd(dutySavings),
      vatSavingsCents: vatSavings,
      vatSavings: CustomsEngine.usd(vatSavings),
      mfnDuties: CustomsEngine.usd(mfn.dutiesCents),
      preferentialDuties: CustomsEngine.usd(pref.dutiesCents),
      mfnRates: rates.map(bp => CustomsEngine.pct(bp)),
      text: text,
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

  /**
   * Non-mutating FX & freight shock stress test over the current filing (public fields only).
   *
   * :param filing: {destination, incoterm, claimPreference, lines, freightQuote}.
   * :param options: {fxShockPct (-15..15), freightShockPct (0..40), fxSnapshot}.
   * :return: Stress-tested landed cost, exporter payable, destination-currency customs settlement, and FTA cushion.
   */
  static stressTest(filing, { fxShockPct = 0, freightShockPct = 0, fxSnapshot = FxRates.current } = {}) {
    const fxPct = Math.max(-15, Math.min(15, Number.isFinite(Number(fxShockPct)) ? Math.round(Number(fxShockPct)) : 0));
    const freightPct = Math.max(0, Math.min(40, Number.isFinite(Number(freightShockPct)) ? Math.round(Number(freightShockPct)) : 0));
    const currency = FxRates.CURRENCY_BY_DESTINATION[filing.destination] || "USD";
    const base = CustomsEngine.compute(filing);
    const factor = 1 + freightPct / 100;
    const shockedFiling = filing.freightQuote
      ? {
          ...filing,
          freightQuote: {
            ...filing.freightQuote,
            originChargesCents: Math.round(filing.freightQuote.originChargesCents * factor),
            mainFreightCents: Math.round(filing.freightQuote.mainFreightCents * factor),
            destinationChargesCents: Math.round(filing.freightQuote.destinationChargesCents * factor),
          },
        }
      : { ...filing };
    const stressed = CustomsEngine.compute(shockedFiling);
    const baseRate = fxSnapshot.rates[currency] ?? 1;
    const shockedRate = currency === "USD" || fxPct === 0
      ? baseRate
      : Number((baseRate * (1 + fxPct / 100)).toFixed(baseRate >= 100 ? 2 : 5));
    const shockedSnapshot = { ...fxSnapshot, rates: { ...fxSnapshot.rates, [currency]: shockedRate } };
    const baseCustomsCents = base.dutiesCents + base.feesCents + base.importVatCents;
    const stressedCustomsCents = stressed.dutiesCents + stressed.feesCents + stressed.importVatCents;
    const fta = CustomsEngine.ftaSavings(shockedFiling);
    return {
      fxShockPct: fxPct,
      freightShockPct: freightPct,
      hasFreight: Boolean(filing.freightQuote),
      incoterm: filing.incoterm,
      currency,
      baseRate,
      shockedRate,
      baseLandedCents: base.landedCostCents,
      shockedLandedCents: stressed.landedCostCents,
      deltaLandedCents: stressed.landedCostCents - base.landedCostCents,
      baseExporterCents: base.exporterBorneCents,
      shockedExporterCents: stressed.exporterBorneCents,
      deltaExporterCents: stressed.exporterBorneCents - base.exporterBorneCents,
      baseCustomsCents,
      stressedCustomsCents,
      baseCustomsLocal: FxRates.money(baseCustomsCents, currency, fxSnapshot),
      shockedCustomsLocal: FxRates.money(stressedCustomsCents, currency, shockedSnapshot),
      ftaCushionCents: fta.dutySavingsCents + fta.vatSavingsCents,
      ftaAgreement: fta.agreement,
    };
  }

  /**
   * Standard downside stress envelope (+10% FX / +20% freight surcharge) for blind compliance review.
   * Uses strictly public filing data; never touches private sly_data.
   */
  static stressEnvelope(filing, fxSnapshot = FxRates.current) {
    const s = CustomsEngine.stressTest(filing, { fxShockPct: 10, freightShockPct: 20, fxSnapshot });
    const signed = cents => (cents === 0 ? "±$0.00" : `${cents > 0 ? "+" : ""}${CustomsEngine.usd(cents)}`);
    return {
      scenario: "+10% FX / +20% Freight",
      incoterm: s.incoterm,
      hasFreight: s.hasFreight,
      exporterPayable: CustomsEngine.usd(s.shockedExporterCents),
      exporterDelta: signed(s.deltaExporterCents),
      landedTotal: CustomsEngine.usd(s.shockedLandedCents),
      landedDelta: signed(s.deltaLandedCents),
      customsLocal: s.shockedCustomsLocal,
      currency: s.currency,
      ftaCushion: s.ftaAgreement ? `${CustomsEngine.usd(s.ftaCushionCents)} (${s.ftaAgreement})` : "MFN (no FTA)",
    };
  }

  /**
   * Format the active FX & freight stress test as a boardroom-ready plain-text memo.
   * Contains strictly public filing figures (0 private sly_data fields).
   */
  static stressMemo(filing, options = {}) {
    const s = CustomsEngine.stressTest(filing, options);
    const lane = CustomsData.DESTINATIONS[filing.destination];
    const signed = cents => (cents === 0 ? "±$0.00" : `${cents > 0 ? "+" : ""}${CustomsEngine.usd(cents)}`);
    const fxTag = `${s.fxShockPct > 0 ? "+" : ""}${s.fxShockPct}%`;
    const frTag = `+${s.freightShockPct}%`;
    return [
      `PORTDESK SENSITIVITY MEMO · VNCLI -> ${lane?.port || filing.destination} (${s.incoterm})`,
      `Scenario: FX shock ${fxTag} | Freight surcharge ${frTag}`,
      `Exporter (${s.incoterm}): ${CustomsEngine.usd(s.shockedExporterCents)} (${signed(s.deltaExporterCents)} vs ${CustomsEngine.usd(s.baseExporterCents)})`,
      `Total landed cost: ${CustomsEngine.usd(s.shockedLandedCents)} (${s.hasFreight ? `${signed(s.deltaLandedCents)} CIF/freight cascade` : "attach HarborQuote for freight shock"})`,
      `Customs settlement (${s.currency}): ${s.shockedCustomsLocal}${s.currency === "USD" ? "" : ` @ 1 USD = ${s.shockedRate} ${s.currency}`}`,
      `FTA duty cushion: ${s.ftaAgreement ? `${CustomsEngine.usd(s.ftaCushionCents)} (${s.ftaAgreement} vs MFN)` : "MFN lane"}`,
      "Privacy boundary: public filing facts only (0 private sly_data fields).",
    ].join("\n");
  }
}
