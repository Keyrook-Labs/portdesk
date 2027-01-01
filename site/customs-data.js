// PortDesk reference data: the export catalog, the tariff schedule by destination, the
// destination tax and fee rules, and the compliance documents each line needs.
//
// The rates are an indicative schedule compiled for this desk (dataset PD-TARIFF-2025.4).
// The page shows the dataset id next to every duty figure. Verify against the
// destination's official tariff (HTSUS, EU TARIC, Japan Customs, Singapore Customs, UK
// Integrated Tariff) before a real filing.

/**
 * Static reference data for PortDesk. Nothing here is private: private values live in
 * the confidential vault in app.js and never appear in this module.
 */
export class CustomsData {
  static DATASET = "PD-TARIFF-2025.4";

  static EXPORTER = {
    name: "Lotus Bay Trading Co., Ltd.",
    city: "Ho Chi Minh City",
    country: "VN",
    originPort: "VNCLI",
    originPortName: "Cat Lai, Ho Chi Minh City",
    originAirport: "SGN",
  };

  static SECTORS = {
    cold_chain: "Cold-chain seafood & produce",
    electronics: "Precision electronics",
    medical: "Medical diagnostics",
    industrial: "Industrial components",
  };

  // Temperature regimes. One filing ships under one regime (one B/L, one equipment type).
  static REGIMES = {
    frozen: "Frozen, −18 °C or colder",
    chilled: "Chilled, +2 °C to +13 °C",
    ambient: "Ambient (dry)",
  };

  /**
   * Eleven export SKUs. Prices are the commercial-invoice unit prices in US cents, which the
   * exporter declares to customs; wholesale cost is NOT here (it is private, in the vault).
   */
  static SKUS = [
    { id: "SHRIMP-1620", sector: "cold_chain", hs: "030617", name: "Frozen whiteleg shrimp, peeled & deveined, 16/20 ct", unit: "carton 10 kg", unitPriceCents: 9800, netKg: 10, grossKg: 11.2, m3: 0.032, regime: "frozen", food: true, wildCaught: false },
    { id: "MANGO-CATCHU", sector: "cold_chain", hs: "080450", name: "Fresh Cat Chu mangoes, Grade 1", unit: "carton 5 kg", unitPriceCents: 1650, netKg: 5, grossKg: 5.6, m3: 0.018, regime: "chilled", food: true, plant: true },
    { id: "TUNA-LOIN-YF", sector: "cold_chain", hs: "030487", name: "Frozen yellowfin tuna loins, vacuum-packed", unit: "carton 20 kg", unitPriceCents: 21000, netKg: 20, grossKg: 21.5, m3: 0.045, regime: "frozen", food: true, wildCaught: true },
    { id: "SQUID-LOLIGO", sector: "cold_chain", hs: "030743", name: "Frozen loligo squid tubes & tentacles, IQF", unit: "carton 10 kg", unitPriceCents: 6400, netKg: 10, grossKg: 11, m3: 0.028, regime: "frozen", food: true, wildCaught: true, japanCatchDoc: true },
    { id: "LIB-48V-2K", sector: "electronics", hs: "850760", name: "Li-ion battery pack 48 V · 2.0 kWh (UN3480)", unit: "pack", unitPriceCents: 64000, netKg: 17.2, grossKg: 18.5, m3: 0.04, regime: "ambient", dangerous: "UN3480 Class 9" },
    { id: "GW-IOT-5G", sector: "electronics", hs: "851762", name: "Industrial 5G IoT gateway, DIN-rail", unit: "unit", unitPriceCents: 18500, netKg: 1.1, grossKg: 1.4, m3: 0.006, regime: "ambient" },
    { id: "MCU-M7-REEL", sector: "electronics", hs: "854231", name: "Cortex-M7 microcontrollers, reel of 2,000", unit: "reel", unitPriceCents: 520000, netKg: 1.6, grossKg: 2.1, m3: 0.01, regime: "ambient", dualUse: true },
    { id: "IVD-PCR-96", sector: "medical", hs: "382219", name: "Real-time PCR diagnostic reagent kit, 96 tests", unit: "kit", unitPriceCents: 42000, netKg: 0.9, grossKg: 1.2, m3: 0.004, regime: "chilled", ivd: true },
    { id: "US-PROBE-C5", sector: "medical", hs: "901812", name: "Convex ultrasound transducer probe C5-2", unit: "unit", unitPriceCents: 235000, netKg: 1.9, grossKg: 2.8, m3: 0.012, regime: "ambient", device: true },
    { id: "BRG-6205-50", sector: "industrial", hs: "848210", name: "Deep-groove ball bearings 6205-2RS, box of 50", unit: "box", unitPriceCents: 9600, netKg: 9.8, grossKg: 10.5, m3: 0.012, regime: "ambient" },
    { id: "PUMP-CF-7K5", sector: "industrial", hs: "841370", name: "Centrifugal water pump, 7.5 kW", unit: "unit", unitPriceCents: 118000, netKg: 88, grossKg: 96, m3: 0.42, regime: "ambient" },
  ];

  static HS_TITLES = {
    "030617": "Shrimps and prawns, frozen (other)",
    "080450": "Guavas, mangoes and mangosteens, fresh or dried",
    "030487": "Tuna fillets, frozen",
    "030743": "Cuttle fish and squid, frozen",
    "850760": "Lithium-ion accumulators",
    "851762": "Machines for the reception, conversion and transmission of data",
    "854231": "Electronic integrated circuits: processors and controllers",
    "382219": "Diagnostic or laboratory reagents on a backing (other)",
    "901812": "Ultrasonic scanning apparatus",
    "848210": "Ball bearings",
    "841370": "Centrifugal pumps (other)",
  };

  /**
   * Destinations: the lane's port and airport, the customs valuation basis, the trade
   * agreement Vietnam-origin goods can claim, its origin document, import VAT and fees.
   */
  static DESTINATIONS = {
    US: { name: "United States", port: "USLAX", portName: "Los Angeles", airport: "LAX", basis: "FOB", fta: null, originDoc: null, originDocShort: null, dutyRegion: "US", vatStandard: 0, vatFood: 0, vatName: "none (no federal VAT)", fees: "us" },
    EU: { name: "European Union (Netherlands)", port: "NLRTM", portName: "Rotterdam", airport: "AMS", basis: "CIF", fta: "EVFTA", originDoc: "REX origin statement or EUR.1 (EVFTA)", originDocShort: "EUR.1 / REX", dutyRegion: "EU", vatStandard: 21, vatFood: 9, vatName: "Dutch import VAT", fees: null },
    JP: { name: "Japan", port: "JPTYO", portName: "Tokyo", airport: "NRT", basis: "CIF", fta: "CPTPP", originDoc: "CPTPP certification of origin", originDocShort: "CPTPP certification", dutyRegion: "Japanese", vatStandard: 10, vatFood: 8, vatName: "Japanese consumption tax", fees: null },
    SG: { name: "Singapore", port: "SGSIN", portName: "Singapore", airport: "SIN", basis: "CIF", fta: "ATIGA", originDoc: "ATIGA Form D", originDocShort: "Form D", dutyRegion: "Singapore", vatStandard: 9, vatFood: 9, vatName: "Singapore import GST", fees: null },
    GB: { name: "United Kingdom", port: "GBFXT", portName: "Felixstowe", airport: "LHR", basis: "CIF", fta: "UKVFTA", originDoc: "UK origin statement or EUR.1 (UKVFTA)", originDocShort: "EUR.1 / origin statement", dutyRegion: "UK", vatStandard: 20, vatFood: 0, vatName: "UK import VAT", fees: null },
  };

  static AIRPORTS = { SGN: "Tan Son Nhat", LAX: "Los Angeles", AMS: "Amsterdam Schiphol", NRT: "Tokyo Narita", SIN: "Singapore Changi", LHR: "London Heathrow" };

  // Use the filing's market, even if an attached quote is stale after a destination edit.
  static route(country, mode) {
    const lane = CustomsData.DESTINATIONS[country];
    const exporter = CustomsData.EXPORTER;
    return mode === "AIR"
      ? { origin: exporter.originAirport, destination: lane.airport, originName: CustomsData.AIRPORTS[exporter.originAirport], destinationName: CustomsData.AIRPORTS[lane.airport] }
      : { origin: exporter.originPort, destination: lane.port, originName: exporter.originPortName, destinationName: lane.portName };
  }

  /**
   * Duty rates in basis points of the customs value (100 = 1%), by HS code and destination.
   * mfn is the most-favoured-nation rate; pref the agreement rate for Vietnam origin.
   * A specific duty (US mangoes) is in US cents per net kg.
   */
  static TARIFF = {
    "030617": { US: { mfn: 0, pref: 0, note: "US antidumping order A-552-802 may apply" }, EU: { mfn: 1200, pref: 340 }, JP: { mfn: 100, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 1200, pref: 340 } },
    "080450": { US: { mfn: 0, pref: 0, specificCentsPerKg: 6.6, note: "HTSUS 0804.50.40: 6.6¢/kg in season" }, EU: { mfn: 0, pref: 0 }, JP: { mfn: 300, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 0, pref: 0 } },
    "030487": { US: { mfn: 0, pref: 0 }, EU: { mfn: 1800, pref: 0, note: "EVFTA tariff-rate quota" }, JP: { mfn: 350, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 1800, pref: 0 } },
    "030743": { US: { mfn: 0, pref: 0 }, EU: { mfn: 600, pref: 0 }, JP: { mfn: 350, pref: 0, note: "Japan lists CPTPP rates for 0307.43 as free to 0.9% by species; loligo is taken as free" }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 600, pref: 0 } },
    "850760": { US: { mfn: 340, pref: 340 }, EU: { mfn: 270, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 200, pref: 0 } },
    "851762": { US: { mfn: 0, pref: 0 }, EU: { mfn: 0, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 0, pref: 0 } },
    "854231": { US: { mfn: 0, pref: 0 }, EU: { mfn: 0, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 0, pref: 0 } },
    "382219": { US: { mfn: 0, pref: 0 }, EU: { mfn: 0, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 0, pref: 0 } },
    "901812": { US: { mfn: 0, pref: 0 }, EU: { mfn: 0, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 0, pref: 0 } },
    "848210": { US: { mfn: 900, pref: 900 }, EU: { mfn: 800, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 800, pref: 0 } },
    "841370": { US: { mfn: 0, pref: 0 }, EU: { mfn: 170, pref: 0 }, JP: { mfn: 0, pref: 0 }, SG: { mfn: 0, pref: 0 }, GB: { mfn: 170, pref: 0 } },
  };

  /**
   * US entry fees. Merchandise Processing Fee 0.3464% of the FOB value with a floor and
   * cap (FY2026), and the Harbor Maintenance Fee 0.125% on ocean entries.
   */
  static US_FEES = { mpfBp: 34.64, mpfMinCents: 3358, mpfMaxCents: 65150, hmfBp: 12.5 };

  // Charges the exporter pays at origin, and the estimated destination brokerage under DDP.
  static EXPORT_FILING_FEE_CENTS = 4500;
  static DDP_BROKERAGE_CENTS = 18500;
  // Cargo insurance: 0.20% of 110% of (FOB + main freight), the usual CIF cover.
  static INSURANCE_RATE_BP = 20;
  static INSURANCE_COVER_PCT = 110;

  static INCOTERMS = {
    FOB: "Free On Board: the exporter pays export clearance and origin charges; the buyer pays freight onward.",
    CIF: "Cost, Insurance & Freight: the exporter also pays main freight and cargo insurance to the destination port.",
    DDP: "Delivered Duty Paid: the exporter also pays destination charges, import duties, fees and import VAT.",
  };

  /**
   * Four export lanes from Cat Lai that the page loads in one click, each a complete draft.
   * The first is the seeded filing. The last is a thin-margin order delivered duty paid,
   * built to sit below the demo ledger's 12% margin floor. No private value is in any lane.
   */
  static CORRIDORS = [
    {
      id: "rotterdam", name: "Cat Lai → Rotterdam · Seafood", terms: "EVFTA · € EUR",
      summary: "Shrimp and tuna under CIF in one 40′ reefer.",
      draft: { destination: "EU", incoterm: "CIF", claimPreference: true, lines: [{ sku: "SHRIMP-1620", quantity: 1200 }, { sku: "TUNA-LOIN-YF", quantity: 300 }] },
    },
    {
      id: "tokyo", name: "Cat Lai → Tokyo · Tuna & Squid", terms: "CPTPP · ¥ JPY",
      summary: "Tuna loins and loligo squid under CIF, a short intra-Asia sailing.",
      draft: { destination: "JP", incoterm: "CIF", claimPreference: true, lines: [{ sku: "TUNA-LOIN-YF", quantity: 320 }, { sku: "SQUID-LOLIGO", quantity: 800 }] },
    },
    {
      id: "felixstowe", name: "Cat Lai → Felixstowe · Frozen Prawns", terms: "UKVFTA · £ GBP",
      summary: "2,000 cartons of prawns under CIF, more than one reefer holds.",
      draft: { destination: "GB", incoterm: "CIF", claimPreference: true, lines: [{ sku: "SHRIMP-1620", quantity: 2000 }] },
    },
    {
      id: "tight-margin", name: "Tight-Margin Stress Test", terms: "Triggers sly_data Guardrail",
      summary: "Thin-margin squid delivered duty paid to Los Angeles. The private margin check turns to Below floor in this browser.",
      draft: { destination: "US", incoterm: "DDP", claimPreference: true, lines: [{ sku: "SQUID-LOLIGO", quantity: 1600 }] },
    },
  ];

  /**
   * The compliance documents a set of lines needs on a lane. Each has a stable id, which
   * the page's checklist uses for the human attestation.
   *
   * :param sku: A SKU from SKUS.
   * :param destination: A key of DESTINATIONS.
   * :param claimPreference: Whether the filing claims agreement rates.
   * :return: A list of {id, title, reason}.
   */
  static documentsFor(sku, destination, claimPreference = true) {
    const docs = [];
    const add = (id, title, reason) => docs.push({ id, title, reason });
    if (sku.plant) {
      add("phyto", "Phytosanitary certificate (PPD Vietnam)", `${sku.name}: fresh plant product`);
    }
    if (sku.food && !sku.plant) {
      add("health-cert", "Veterinary health certificate (NAFIQAD)", `${sku.name}: fishery product`);
    }
    if (sku.wildCaught && (destination === "EU" || destination === "GB")) {
      add("catch-cert", "IUU catch certificate", `${sku.name}: wild-caught seafood into ${destination}`);
    }
    if (sku.japanCatchDoc && destination === "JP") {
      add("catch-cert", "IUU catch certificate", `${sku.name}: squid into Japan needs a catch certificate`);
    }
    if (sku.food && destination === "US") {
      add("fda-prior-notice", "FDA Prior Notice confirmation", `${sku.name}: food into the US`);
    }
    if (sku.food && destination === "JP") {
      add("mhlw-notice", "MHLW food import notification", `${sku.name}: food into Japan`);
    }
    if (sku.regime !== "ambient") {
      add("temp-log", "Cold-chain temperature log & reefer set-point", `${sku.name}: ${CustomsData.REGIMES[sku.regime]}`);
    }
    if (sku.dangerous) {
      add("un383", "UN38.3 test summary + DG declaration (Class 9)", `${sku.name}: ${sku.dangerous}`);
    }
    if (sku.dualUse) {
      add("export-control", "Dual-use export-control screening record", `${sku.name}: controller ICs are screened against dual-use lists`);
    }
    if (sku.device || sku.ivd) {
      const reg = { US: "FDA establishment registration & device listing", EU: sku.ivd ? "IVDR CE declaration of conformity" : "MDR CE declaration of conformity", JP: "PMDA marketing authorisation (MAH)", SG: "HSA medical device registration", GB: "MHRA registration (UKCA / UKRP)" };
      add(sku.ivd ? "device-reg-ivd" : "device-reg-device", reg[destination], `${sku.name}: regulated medical product`);
    }
    if (claimPreference && CustomsData.prefersAgreement(sku, destination)) {
      add("origin-proof", CustomsData.DESTINATIONS[destination].originDoc, `${sku.name}: claims the ${CustomsData.DESTINATIONS[destination].fta} preferential rate`);
    }
    return docs;
  }

  /**
   * Tell whether a line can claim a lower agreement rate on a lane.
   *
   * :param sku: A SKU.
   * :param destination: A destination key.
   * :return: True when the agreement rate is lower than the MFN rate.
   */
  static prefersAgreement(sku, destination) {
    const row = CustomsData.TARIFF[sku.hs][destination];
    return Boolean(CustomsData.DESTINATIONS[destination].fta) && row.pref < row.mfn;
  }

  /**
   * Find a SKU by id.
   *
   * :param id: The SKU id.
   * :return: The SKU, or null.
   */
  static sku(id) {
    return CustomsData.SKUS.find(entry => entry.id === id) || null;
  }

  static skuIds() {
    return CustomsData.SKUS.map(entry => entry.id);
  }

  static destinationIds() {
    return Object.keys(CustomsData.DESTINATIONS);
  }
}
