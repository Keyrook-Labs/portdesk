// HarborQuote's tariff sheet and quoting rules: ocean FCL and LCL lanes from Vietnam,
// an air rate card from Ho Chi Minh City (SGN), port congestion buffers, sailing dates
// and the signed-by-digest quote token. Amounts are integer US cents.
// The sheet (HQ-TS-2025-W49) is an indicative tariff for this demo desk; the carriers
// are HarborQuote's own fictional partner lines.
import { Digest } from "./digest.js";

/**
 * Tariff data. Nothing here belongs to a visitor.
 */
export class FreightData {
  static SHEET = "HQ-TS-2025-W49";

  static PORTS = {
    VNCLI: { name: "Cat Lai, Ho Chi Minh City", country: "VN", kind: "sea" },
    VNHPH: { name: "Hai Phong", country: "VN", kind: "sea" },
    USLAX: { name: "Los Angeles", country: "US", kind: "sea" },
    NLRTM: { name: "Rotterdam", country: "NL", kind: "sea" },
    JPTYO: { name: "Tokyo", country: "JP", kind: "sea" },
    SGSIN: { name: "Singapore", country: "SG", kind: "sea" },
    GBFXT: { name: "Felixstowe", country: "GB", kind: "sea" },
    SGN: { name: "Tan Son Nhat, Ho Chi Minh City", country: "VN", kind: "air" },
    LAX: { name: "Los Angeles International", country: "US", kind: "air" },
    AMS: { name: "Amsterdam Schiphol", country: "NL", kind: "air" },
    NRT: { name: "Tokyo Narita", country: "JP", kind: "air" },
    SIN: { name: "Singapore Changi", country: "SG", kind: "air" },
    LHR: { name: "London Heathrow", country: "GB", kind: "air" },
  };

  static CARRIERS = {
    SPL: "Saigon Pacific Line",
    MXL: "Mekong Express Lines",
    LAC: "Lotus Air Cargo",
  };

  static WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // Ocean lanes. Rates in USD per container; LCL in USD per W/M (1 m³ or 1,000 kg).
  static OCEAN = [
    { o: "VNCLI", d: "USLAX", carrier: "SPL", service: "TPX Trans-Pacific Express", transit: 18, cutoff: 3, base: { "20GP": 1850, "40HC": 2450, "40RF": 4900 }, baf: { "20GP": 210, "40HC": 380, "40RF": 420 }, lcl: 92 },
    { o: "VNCLI", d: "NLRTM", carrier: "MXL", service: "AE7 Asia–North Europe", transit: 30, cutoff: 5, base: { "20GP": 1650, "40HC": 2750, "40RF": 5150 }, baf: { "20GP": 260, "40HC": 470, "40RF": 520 }, lcl: 68 },
    { o: "VNCLI", d: "JPTYO", carrier: "SPL", service: "JVX Japan–Vietnam", transit: 9, cutoff: 1, base: { "20GP": 380, "40HC": 620, "40RF": 1380 }, baf: { "20GP": 60, "40HC": 110, "40RF": 130 }, lcl: 41 },
    { o: "VNCLI", d: "SGSIN", carrier: "MXL", service: "SGX Intra-Asia shuttle", transit: 3, cutoff: 2, base: { "20GP": 210, "40HC": 340, "40RF": 820 }, baf: { "20GP": 30, "40HC": 55, "40RF": 70 }, lcl: 26 },
    { o: "VNCLI", d: "GBFXT", carrier: "MXL", service: "AE7 Asia–North Europe", transit: 33, cutoff: 5, base: { "20GP": 1720, "40HC": 2890, "40RF": 5320 }, baf: { "20GP": 270, "40HC": 490, "40RF": 540 }, lcl: 74 },
    { o: "VNHPH", d: "USLAX", carrier: "SPL", service: "TPN Trans-Pacific North", transit: 20, cutoff: 4, base: { "20GP": 1920, "40HC": 2560, "40RF": 5050 }, baf: { "20GP": 220, "40HC": 395, "40RF": 435 }, lcl: 96 },
    { o: "VNHPH", d: "NLRTM", carrier: "MXL", service: "AE5 North Vietnam–Europe", transit: 33, cutoff: 6, base: { "20GP": 1700, "40HC": 2840, "40RF": 5280 }, baf: { "20GP": 270, "40HC": 485, "40RF": 535 }, lcl: 71 },
    { o: "VNHPH", d: "JPTYO", carrier: "SPL", service: "JHX Japan–Hai Phong", transit: 6, cutoff: 2, base: { "20GP": 340, "40HC": 560, "40RF": 1290 }, baf: { "20GP": 55, "40HC": 100, "40RF": 120 }, lcl: 38 },
    { o: "VNHPH", d: "SGSIN", carrier: "MXL", service: "SGN2 Intra-Asia", transit: 5, cutoff: 3, base: { "20GP": 250, "40HC": 390, "40RF": 900 }, baf: { "20GP": 35, "40HC": 60, "40RF": 75 }, lcl: 29 },
    { o: "VNHPH", d: "GBFXT", carrier: "MXL", service: "AE5 North Vietnam–Europe", transit: 35, cutoff: 6, base: { "20GP": 1780, "40HC": 2960, "40RF": 5420 }, baf: { "20GP": 280, "40HC": 500, "40RF": 550 }, lcl: 77 },
  ];

  // Air rate card from SGN, USD per chargeable kg, flights daily.
  static AIR = [
    { o: "SGN", d: "LAX", rate: 4.2, transit: 2 },
    { o: "SGN", d: "AMS", rate: 3.85, transit: 2 },
    { o: "SGN", d: "NRT", rate: 2.6, transit: 1 },
    { o: "SGN", d: "SIN", rate: 1.45, transit: 1 },
    { o: "SGN", d: "LHR", rate: 3.95, transit: 2 },
  ];

  static AIR_SURCHARGES = { fuel: 0.85, screening: 0.12, frozen: 0.4, chilled: 0.65, dangerous: 0.9, minimumUsd: 150, originPerKg: 0.08, awbUsd: 35, destinationPerKg: 0.15, destinationFlatUsd: 55, maxChargeableKg: 20000 };

  // Usable volume and max payload per box, the same figures PortDesk plans with.
  static EQUIPMENT = {
    "20GP": { m3: 28, kg: 25000, label: "20′ dry" },
    "40HC": { m3: 68, kg: 26500, label: "40′ high-cube dry" },
    "40RF": { m3: 58.9, kg: 26500, label: "40′ reefer" },
  };

  static ORIGIN_THC = { "20GP": 125, "40HC": 190, "40RF": 255 };
  static BL_FEE = 45;
  static REEFER_SURCHARGE = 180;
  static DG_SURCHARGE = 450;
  static LCL_DG_FLAT = 150;
  static LCL_ORIGIN_CFS = 14;
  static DESTINATION_THC = {
    USLAX: { "20GP": 620, "40HC": 780, "40RF": 860, lcl: 32 },
    NLRTM: { "20GP": 290, "40HC": 385, "40RF": 440, lcl: 26 },
    JPTYO: { "20GP": 330, "40HC": 440, "40RF": 520, lcl: 29 },
    SGSIN: { "20GP": 170, "40HC": 240, "40RF": 300, lcl: 18 },
    GBFXT: { "20GP": 320, "40HC": 420, "40RF": 480, lcl: 28 },
  };

  // Congestion board for the sheet's week: extra days to plan at each destination.
  static CONGESTION = {
    USLAX: { level: "moderate", bufferDays: 2, note: "Yard utilisation 78%; chassis supply normal." },
    NLRTM: { level: "high", bufferDays: 4, note: "Yard utilisation 91%; barge and rail connections delayed." },
    JPTYO: { level: "low", bufferDays: 1, note: "Berths on schedule." },
    SGSIN: { level: "moderate", bufferDays: 2, note: "Average berth wait 1.2 days." },
    GBFXT: { level: "moderate", bufferDays: 3, note: "Vessel bunching after weather delays." },
    LAX: { level: "low", bufferDays: 1, note: "Cargo terminals normal." },
    AMS: { level: "low", bufferDays: 1, note: "Cargo terminals normal." },
    NRT: { level: "low", bufferDays: 0, note: "Cargo terminals normal." },
    SIN: { level: "low", bufferDays: 0, note: "Cargo terminals normal." },
    LHR: { level: "moderate", bufferDays: 1, note: "Import sheds busy." },
  };

  static DESK = {
    booking: "HarborQuote quotes from its tariff sheet only. Book space with the carrier named on the lane; the quote token goes with the booking request.",
    page: new URL("./", import.meta.url).href,
  };

  static INCOTERMS = {
    EXW: "Buyer pays everything from the seller's door.",
    FCA: "Seller clears export and hands over to the buyer's carrier; buyer pays main freight.",
    FOB: "Seller clears export and loads on board at the origin port; buyer pays main freight.",
    CFR: "Seller pays main freight to the destination port; risk passes on board.",
    CIF: "As CFR, plus seller insures the cargo (110% cover).",
    DAP: "Seller pays freight to the named place; buyer clears import and pays duties.",
    DDP: "Seller pays everything, including import duties and VAT.",
  };
}

/**
 * Quoting rules over FreightData.
 */
export class FreightEngine {
  static CLASSES = ["general", "dangerous", "chilled", "frozen"];

  static usd(cents) {
    const abs = Math.abs(Math.round(cents));
    return `${cents < 0 ? "−" : ""}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
  }

  /**
   * Format a Date as YYYY-MM-DD in local time.
   *
   * :param date: A Date.
   * :return: The ISO date.
   */
  static iso(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  static label(date) {
    return date.toLocaleDateString("en-US", { weekday: "short", year: "numeric", month: "short", day: "numeric" });
  }

  static addDays(date, days) {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    next.setDate(next.getDate() + days);
    return next;
  }

  /**
   * List the lanes, optionally filtered, with rates and weekly cutoffs.
   *
   * :param filter: {originPort?, destinationPort?}.
   * :return: {sheet, ocean, air, incoterms}.
   */
  static lanes(filter = {}) {
    const match = lane => (!filter.originPort || lane.o === filter.originPort) && (!filter.destinationPort || lane.d === filter.destinationPort);
    return {
      sheet: FreightData.SHEET,
      currency: "USD",
      ocean: FreightData.OCEAN.filter(match).map(lane => ({
        lane: `${lane.o} → ${lane.d}`,
        originPort: lane.o,
        destinationPort: lane.d,
        destinationName: FreightData.PORTS[lane.d].name,
        carrier: `${FreightData.CARRIERS[lane.carrier]} (${lane.carrier})`,
        service: lane.service,
        transitDays: lane.transit,
        weeklyCutoff: FreightData.WEEKDAYS[lane.cutoff],
        ratePer20GP: FreightEngine.usd(lane.base["20GP"] * 100),
        ratePer40HC: FreightEngine.usd(lane.base["40HC"] * 100),
        ratePer40RF: FreightEngine.usd(lane.base["40RF"] * 100),
        bafPer40HC: FreightEngine.usd(lane.baf["40HC"] * 100),
        lclPerWm: FreightEngine.usd(lane.lcl * 100),
      })),
      air: FreightData.AIR.filter(match).map(lane => ({
        lane: `${lane.o} → ${lane.d}`,
        originPort: lane.o,
        destinationPort: lane.d,
        carrier: `${FreightData.CARRIERS.LAC} (LAC)`,
        ratePerKg: `$${lane.rate.toFixed(2)}`,
        transitDays: lane.transit,
        schedule: "Daily; cutoff the day before departure",
      })),
      surcharges: {
        reeferPerContainer: FreightEngine.usd(FreightData.REEFER_SURCHARGE * 100),
        dangerousGoodsPerContainer: FreightEngine.usd(FreightData.DG_SURCHARGE * 100),
        airFuelPerKg: `$${FreightData.AIR_SURCHARGES.fuel.toFixed(2)}`,
      },
      incoterms: FreightData.INCOTERMS,
      pageFacts: FreightData.DESK,
    };
  }

  /**
   * Congestion buffers for one port, or for every port.
   *
   * :param port: A port or airport code, or undefined.
   * :return: {sheet, ports: [...]} or a refusal.
   */
  static congestion(port) {
    if (port !== undefined && !FreightData.CONGESTION[port]) {
      return { ok: false, reason: `HarborQuote has no congestion data for ${port}.`, field: "port" };
    }
    const codes = port ? [port] : Object.keys(FreightData.CONGESTION);
    return {
      sheet: FreightData.SHEET,
      ports: codes.map(code => ({ port: code, name: FreightData.PORTS[code].name, ...FreightData.CONGESTION[code] })),
    };
  }

  /**
   * Pick equipment and count for FCL cargo.
   *
   * :param cargoClass: The cargo class.
   * :param grossKg: Gross weight.
   * :param volumeM3: Volume.
   * :param requested: "auto" or an equipment code.
   * :return: {ok, equipment, count} or a refusal.
   */
  static plan(cargoClass, grossKg, volumeM3, requested = "auto") {
    const reefer = cargoClass === "chilled" || cargoClass === "frozen";
    let type = requested;
    if (requested === "auto") {
      const small = FreightData.EQUIPMENT["20GP"];
      type = reefer ? "40RF" : (volumeM3 <= small.m3 && grossKg <= small.kg ? "20GP" : "40HC");
    } else if (reefer && requested !== "40RF") {
      return { ok: false, reason: `${cargoClass} cargo needs a 40RF reefer.`, field: "equipment" };
    } else if (!reefer && requested === "40RF") {
      return { ok: false, reason: "Reefers are for chilled or frozen cargo.", field: "equipment" };
    }
    const box = FreightData.EQUIPMENT[type];
    // Compare volumes in hundredths of m³, so an exact multiple of 58.9 never rounds up.
    const count = Math.max(1, Math.ceil(Math.round(volumeM3 * 100) / Math.round(box.m3 * 100)), Math.ceil(grossKg / box.kg));
    if (count > 20) {
      return { ok: false, reason: "That needs more than 20 containers. Ask HarborQuote's desk for a contract rate.", field: "grossKg" };
    }
    return { ok: true, equipment: type, count: count };
  }

  /**
   * Quote one shipment. Changes nothing.
   *
   * :param args: {originPort, destinationPort, mode, cargoClass, grossKg, volumeM3, equipment?}.
   * :param now: Today as a Date.
   * :return: The quote with its token, or {ok: false, reason, field}.
   */
  static quote(args, now = new Date()) {
    const { originPort, destinationPort, mode, cargoClass, grossKg } = args;
    const volumeCm3 = Math.round(Number(args.volumeM3) * 100);
    const volumeM3 = volumeCm3 / 100;
    if (!FreightEngine.CLASSES.includes(cargoClass)) {
      return { ok: false, reason: `Cargo class must be one of ${FreightEngine.CLASSES.join(", ")}.`, field: "cargoClass" };
    }
    if (!Number.isInteger(grossKg) || grossKg < 1 || grossKg > 500000) {
      return { ok: false, reason: "Gross weight must be a whole number of kg from 1 to 500,000.", field: "grossKg" };
    }
    if (!(volumeCm3 >= 1 && volumeCm3 <= 200000)) {
      return { ok: false, reason: "Volume must be from 0.01 to 2,000 m³.", field: "volumeM3" };
    }
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const compact = date => FreightEngine.iso(date).replace(/-/g, "");
    let lane;
    let equipment;
    let containers = 0;
    let chargeableKg = grossKg;
    let origin = 0;
    let main = 0;
    let destination = 0;
    let transit;
    let carrier;
    let schedule;
    const lines = [];
    const add = (where, item, usdAmount) => {
      const cents = Math.round(usdAmount * 100);
      lines.push({ where, item, amount: FreightEngine.usd(cents), amountCents: cents });
      if (where === "origin") origin += cents;
      if (where === "main") main += cents;
      if (where === "destination") destination += cents;
    };
    if (mode === "AIR") {
      lane = FreightData.AIR.find(entry => entry.o === originPort && entry.d === destinationPort);
      if (!lane) {
        return { ok: false, reason: `No air lane ${originPort} → ${destinationPort}. Air lanes: ${FreightData.AIR.map(entry => `${entry.o} → ${entry.d}`).join(", ")}.`, field: "destinationPort" };
      }
      const s = FreightData.AIR_SURCHARGES;
      chargeableKg = Math.max(grossKg, Math.ceil(volumeM3 * 167));
      if (chargeableKg > s.maxChargeableKg) {
        return { ok: false, reason: `${chargeableKg} kg chargeable is over the ${s.maxChargeableKg} kg air limit. Ship it by ocean or ask for a charter.`, field: "grossKg" };
      }
      equipment = "AWB";
      carrier = "LAC";
      transit = lane.transit;
      add("origin", "Airport handling", s.originPerKg * chargeableKg);
      add("origin", "Air waybill fee", s.awbUsd);
      add("main", `Air freight ${chargeableKg} kg × $${lane.rate.toFixed(2)}`, Math.max(s.minimumUsd, lane.rate * chargeableKg));
      add("main", "Fuel surcharge", s.fuel * chargeableKg);
      add("main", "Security screening", s.screening * chargeableKg);
      if (cargoClass === "frozen" || cargoClass === "chilled" || cargoClass === "dangerous") {
        const name = { frozen: "Perishable (frozen) handling", chilled: "Cool-chain (+2 to +8 °C) handling", dangerous: "Dangerous goods, cargo aircraft only" }[cargoClass];
        add("main", name, s[cargoClass] * chargeableKg);
      }
      add("destination", "Destination handling", s.destinationPerKg * chargeableKg + s.destinationFlatUsd);
      schedule = [1, 2, 3].map(offset => {
        const etd = FreightEngine.addDays(today, offset);
        return { cutoff: FreightEngine.iso(FreightEngine.addDays(etd, -1)), departure: FreightEngine.iso(etd), departureLabel: FreightEngine.label(etd), arrival: FreightEngine.iso(FreightEngine.addDays(etd, lane.transit)) };
      });
    } else if (mode === "OCEAN" || mode === "LCL") {
      lane = FreightData.OCEAN.find(entry => entry.o === originPort && entry.d === destinationPort);
      if (!lane) {
        return { ok: false, reason: `No ocean lane ${originPort} → ${destinationPort}. Ocean lanes run from VNCLI or VNHPH to USLAX, NLRTM, JPTYO, SGSIN and GBFXT.`, field: "destinationPort" };
      }
      carrier = lane.carrier;
      transit = lane.transit;
      if (mode === "LCL") {
        if (cargoClass === "chilled" || cargoClass === "frozen") {
          return { ok: false, reason: "LCL consolidation is for dry cargo only. Quote chilled or frozen cargo as OCEAN (a reefer).", field: "mode" };
        }
        const wm = Math.max(1, Math.max(volumeM3, grossKg / 1000));
        const wmRounded = Math.round(wm * 100) / 100;
        equipment = "LCL";
        chargeableKg = Math.round(wmRounded * 1000);
        add("origin", `Origin CFS ${wmRounded} W/M`, FreightData.LCL_ORIGIN_CFS * wmRounded);
        add("origin", "Bill of lading fee", FreightData.BL_FEE);
        add("main", `LCL ocean freight ${wmRounded} W/M × $${lane.lcl}`, lane.lcl * wmRounded);
        if (cargoClass === "dangerous") {
          add("main", "Dangerous goods (LCL)", FreightData.LCL_DG_FLAT);
        }
        add("destination", `Destination CFS ${wmRounded} W/M`, FreightData.DESTINATION_THC[lane.d].lcl * wmRounded);
      } else {
        const plan = FreightEngine.plan(cargoClass, grossKg, volumeM3, args.equipment || "auto");
        if (!plan.ok) {
          return plan;
        }
        equipment = plan.equipment;
        containers = plan.count;
        add("origin", `Origin terminal handling ${containers} × ${equipment}`, FreightData.ORIGIN_THC[equipment] * containers);
        add("origin", "Bill of lading fee", FreightData.BL_FEE);
        add("main", `Ocean freight ${containers} × ${equipment}`, lane.base[equipment] * containers);
        add("main", `Bunker adjustment (BAF) ${containers} × ${equipment}`, lane.baf[equipment] * containers);
        if (equipment === "40RF") {
          add("main", `Reefer plug-in & monitoring ${containers} ×`, FreightData.REEFER_SURCHARGE * containers);
        }
        if (cargoClass === "dangerous") {
          add("main", `Dangerous goods surcharge ${containers} ×`, FreightData.DG_SURCHARGE * containers);
        }
        add("destination", `Destination terminal handling ${containers} × ${equipment}`, FreightData.DESTINATION_THC[lane.d][equipment] * containers);
      }
      schedule = [];
      let day = FreightEngine.addDays(today, 1);
      while (schedule.length < 3) {
        if (day.getDay() === lane.cutoff) {
          const etd = FreightEngine.addDays(day, 2);
          schedule.push({ cutoff: FreightEngine.iso(day), departure: FreightEngine.iso(etd), departureLabel: FreightEngine.label(etd), arrival: FreightEngine.iso(FreightEngine.addDays(etd, lane.transit)) });
        }
        day = FreightEngine.addDays(day, 1);
      }
    } else {
      return { ok: false, reason: "Mode must be OCEAN (full containers), LCL or AIR.", field: "mode" };
    }
    const congestion = FreightData.CONGESTION[destinationPort];
    const validUntil = FreightEngine.addDays(today, 7);
    const tokenMode = mode === "OCEAN" ? "FCL" : mode;
    const body = ["HQ1", originPort, destinationPort, tokenMode, equipment, containers, cargoClass, grossKg, volumeCm3, chargeableKg, origin, main, destination, transit, congestion.bufferDays, compact(today), compact(validUntil), carrier].join(".");
    const digest = Digest.quoteDigest(body);
    const total = origin + main + destination;
    return {
      ok: true,
      quoteId: `HQ-${originPort}-${destinationPort}-${tokenMode}-${digest.slice(0, 8).toUpperCase()}`,
      quoteToken: `${body}.${digest}`,
      sheet: FreightData.SHEET,
      lane: `${originPort} (${FreightData.PORTS[originPort].name}) → ${destinationPort} (${FreightData.PORTS[destinationPort].name})`,
      mode: tokenMode,
      carrier: `${FreightData.CARRIERS[carrier]} (${carrier})`,
      service: lane.service || "Daily freighter",
      cargoClass: cargoClass,
      equipment: mode === "OCEAN" ? `${containers} × ${FreightData.EQUIPMENT[equipment].label} (${equipment})` : equipment,
      grossKg: grossKg,
      volumeM3: volumeM3,
      chargeableKg: chargeableKg,
      charges: lines.map(({ where, item, amount }) => ({ where, item, amount })),
      originCharges: FreightEngine.usd(origin),
      mainFreight: FreightEngine.usd(main),
      destinationCharges: FreightEngine.usd(destination),
      total: FreightEngine.usd(total),
      totalCents: total,
      transitDays: transit,
      congestion: { level: congestion.level, bufferDays: congestion.bufferDays, note: congestion.note },
      plannedDoorDays: transit + congestion.bufferDays,
      sailings: schedule,
      quotedOn: FreightEngine.iso(today),
      validUntil: FreightEngine.iso(validUntil),
      note: "Indicative tariff quote. HarborQuote does not book space; the quote token lets a filing desk check the amounts.",
    };
  }

  // The freight legs the seller pays under each Incoterm. The buyer pays the rest.
  static FREIGHT_SPLITS = { FOB: ["origin"], CIF: ["origin", "main"], DDP: ["origin", "main", "destination"] };

  /**
   * Split a quote's freight charges between seller and buyer under FOB, CIF and DDP.
   * Freight only: HarborQuote receives no goods value, so insurance, duties and VAT are
   * not priced.
   *
   * :param quote: A result of quote() with ok true.
   * :return: One row per Incoterm with each side's amount and legs.
   */
  static compareIncoterms(quote) {
    const [origin, main, destination] = quote.quoteToken.split(".").slice(10, 13).map(Number);
    const legs = { origin, main, destination };
    const names = { origin: "Origin charges", main: "Main freight", destination: "Destination charges" };
    return Object.entries(FreightEngine.FREIGHT_SPLITS).map(([incoterm, sellerLegs]) => {
      const buyerLegs = Object.keys(legs).filter(leg => !sellerLegs.includes(leg));
      const sum = keys => keys.reduce((total, key) => total + legs[key], 0);
      return {
        incoterm,
        sellerPays: FreightEngine.usd(sum(sellerLegs)),
        sellerPaysCents: sum(sellerLegs),
        sellerCovers: sellerLegs.map(leg => names[leg]),
        buyerPays: FreightEngine.usd(sum(buyerLegs)),
        buyerPaysCents: sum(buyerLegs),
        buyerCovers: buyerLegs.map(leg => names[leg]),
      };
    });
  }

  /**
   * Read a quote as a voyage: the first sailing's cutoff and departure, transit, the
   * destination congestion buffer, the estimated availability date and how full the
   * containers are. The lane, mode and equipment come from the quote token.
   *
   * :param quote: A result of quote() with ok true.
   * :return: {originPort, destinationPort, mode, carrierCode, service, cutoffDate,
   *   departureDate, transitDays, arrivalDate, bufferDays, availableDate, load}; load is
   *   null for LCL and air.
   */
  static voyage(quote) {
    const token = quote.quoteToken.split(".");
    const [, originPort, destinationPort, mode, equipment, containers] = token;
    const sailing = quote.sailings[0];
    const [year, month, day] = sailing.arrival.split("-").map(Number);
    const available = FreightEngine.addDays(new Date(year, month - 1, day), quote.congestion.bufferDays);
    const box = FreightData.EQUIPMENT[equipment];
    const count = Number(containers);
    return {
      originPort,
      destinationPort,
      mode,
      carrierCode: token.at(-2),
      service: mode === "AIR" ? "daily freighter" : quote.service.split(" ")[0],
      cutoffDate: sailing.cutoff,
      departureDate: sailing.departure,
      transitDays: quote.transitDays,
      arrivalDate: sailing.arrival,
      bufferDays: quote.congestion.bufferDays,
      availableDate: FreightEngine.iso(available),
      load: box ? {
        equipment,
        containers: count,
        cubePct: Math.round((quote.volumeM3 / (box.m3 * count)) * 100),
        usableM3: Math.round(box.m3 * count * 100) / 100,
        payloadPct: Math.round((quote.grossKg / (box.kg * count)) * 100),
        maxPayloadKg: box.kg * count,
      } : null,
    };
  }
}
