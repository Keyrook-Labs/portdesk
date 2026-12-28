// Renders HarborQuote's tariff sheet, congestion board, quote desk and voyage schedule.
// Clicking a lane quotes it for the cargo in the quote desk. DOM methods only.
import { FreightData, FreightEngine } from "./freight-engine.js";

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key === "class") {
      node.className = value;
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2), value);
    } else if (key in node && typeof value !== "string") {
      node[key] = value;
    } else {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child instanceof Node ? child : String(child));
    }
  }
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function s(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}

const $ = id => document.getElementById(id);

const shortName = code => FreightData.PORTS[code].name.split(",")[0].replace(/ (International|Schiphol|Narita|Changi|Heathrow)$/, "");
// Tariff rates are whole dollars, so the sheet drops the cents.
const whole = amount => amount.replace(/\.00$/, "");
const badge = code => h("span", { class: `carrier-badge ${code.toLowerCase()}` }, code);
const MODE_NAMES = { FCL: "Ocean FCL", LCL: "Ocean LCL", AIR: "Air freight" };

/**
 * A YYYY-MM-DD date as "Fri, Jan 1".
 */
function day(iso) {
  const [year, month, date] = iso.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/**
 * The HarborQuote page view.
 */
export class QuoteView {
  /**
   * :param desk: App.page.
   */
  static mount(desk) {
    QuoteView.desk = desk;
    const lanes = desk.getCarrierLanes();
    const today = desk.today();
    const networkUrl = `${new URL("./", import.meta.url).href}harborquote`;
    $("sheet-id").textContent = lanes.sheet;
    $("footer-sheet").textContent = lanes.sheet;
    $("network-url").textContent = networkUrl;
    $("endpoint-network").textContent = networkUrl;
    const item = (label, value, cls) => [h("dt", {}, label), h("dd", { class: cls }, value)];
    $("desk-meta").replaceChildren(
      ...item("Today", today.label),
      ...item("Ocean lanes", String(lanes.ocean.length), "mono"),
      ...item("Air lanes", String(lanes.air.length), "mono"),
      ...item("Currency", "USD", "mono"),
    );
    $("lane-rows").replaceChildren(...lanes.ocean.map(lane => {
      const [, carrierName, code] = lane.carrier.match(/^(.*) \((\w+)\)$/);
      return QuoteView.laneRow("OCEAN", lane,
        h("td", {}, h("span", { class: "carrier" }, badge(code), h("span", {}, carrierName)), h("span", { class: "row-sub" }, lane.service)),
        h("td", { class: "num mono" }, `${lane.transitDays} d`),
        h("td", {}, lane.weeklyCutoff.slice(0, 3)),
        h("td", { class: "num mono" }, whole(lane.ratePer20GP)),
        h("td", { class: "num mono" }, whole(lane.ratePer40HC)),
        h("td", { class: "num mono" }, whole(lane.ratePer40RF)),
        h("td", { class: "num mono" }, whole(lane.bafPer40HC)),
        h("td", { class: "num mono" }, whole(lane.lclPerWm)));
    }));
    $("surcharge-note").textContent = `Surcharges: reefer plug-in & monitoring ${lanes.surcharges.reeferPerContainer} per 40RF; dangerous goods ${lanes.surcharges.dangerousGoodsPerContainer} per container. Origin THC and B/L fee are charged at origin, terminal handling at destination. Sailings depart two days after the weekly cutoff.`;
    $("air-rows").replaceChildren(...lanes.air.map(lane => QuoteView.laneRow("AIR", lane,
      h("td", {}, h("span", { class: "carrier" }, badge("LAC"), h("span", {}, FreightData.CARRIERS.LAC))),
      h("td", { class: "num mono" }, lane.ratePerKg),
      h("td", { class: "num mono" }, `${lane.transitDays} d`),
      h("td", {}, lane.schedule))));
    $("incoterm-list").replaceChildren(...Object.entries(lanes.incoterms).flatMap(([term, text]) => [h("dt", { class: "mono" }, term), h("dd", {}, text)]));
    const board = desk.checkPortCongestion();
    const width = { low: 25, moderate: 55, high: 90 };
    $("congestion-list").replaceChildren(...board.ports.map(port => h("li", {},
      h("span", { class: "port mono" }, port.port),
      h("span", { class: "port-name" }, port.name, h("span", { class: "row-sub" }, port.note)),
      h("span", { class: `level ${port.level}` }, h("span", { class: "level-fill", style: `width:${width[port.level]}%` })),
      h("span", { class: "buffer mono" }, `+${port.bufferDays} d`),
    )));
    QuoteView.fillPorts();
    $("quote-form").addEventListener("change", QuoteView.onFormChange);
    $("quote-form").addEventListener("submit", QuoteView.onQuote);
    desk.subscribe(() => QuoteView.renderQuote());
    // Open with a live quote for the sample reefer load, so the voyage is on screen.
    QuoteView.quoteForm();
  }

  /**
   * A tariff row that quotes its lane when clicked. The lane code is a button, so the
   * keyboard can choose it too.
   */
  static laneRow(table, lane, ...cells) {
    const { originPort, destinationPort } = lane;
    return h("tr", {
      class: "lane-row",
      "data-lane": `${table} ${originPort} ${destinationPort}`,
      onclick: () => QuoteView.pickLane(table, originPort, destinationPort),
    },
    h("td", { class: "mono nowrap" },
      h("button", { type: "button", class: "lane-pick", "aria-pressed": "false" }, lane.lane),
      h("span", { class: "row-sub" }, shortName(destinationPort))),
    ...cells);
  }

  static mode() {
    return $("quote-form").elements.mode.value;
  }

  /**
   * List the ports for the chosen mode, keeping the chosen lane: the same port, or the
   * same country's airport or seaport after a switch between air and ocean.
   */
  static fillPorts() {
    const air = QuoteView.mode() === "AIR";
    const origins = air ? ["SGN"] : ["VNCLI", "VNHPH"];
    const lanes = air ? FreightData.AIR : FreightData.OCEAN.filter(lane => lane.o === "VNCLI");
    const country = code => FreightData.PORTS[code]?.country;
    const origin = $("q-origin").value;
    const destination = $("q-dest").value;
    const wanted = country(destination) || "NL";
    const kept = lanes.find(lane => lane.d === destination) || lanes.find(lane => country(lane.d) === wanted);
    $("q-origin").replaceChildren(...origins.map(code => h("option", { value: code }, `${code} · ${shortName(code)}`)));
    $("q-dest").replaceChildren(...lanes.map(lane => h("option", { value: lane.d }, `${lane.d} · ${shortName(lane.d)}`)));
    $("q-origin").value = origins.includes(origin) ? origin : origins[0];
    $("q-dest").value = kept.d;
  }

  /**
   * Put a clicked lane into the quote desk and quote it. An ocean row keeps LCL when the
   * cargo is dry, because LCL consolidation takes no reefer cargo.
   *
   * :param table: "OCEAN" or "AIR", the table clicked.
   * :param origin: The origin code.
   * :param destination: The destination code.
   */
  static pickLane(table, origin, destination) {
    const form = $("quote-form");
    const dry = !["chilled", "frozen"].includes($("q-class").value);
    const mode = table === "AIR" ? "AIR" : (QuoteView.mode() === "LCL" && dry ? "LCL" : "OCEAN");
    form.elements.mode.value = mode;
    QuoteView.fillPorts();
    $("q-origin").value = origin;
    $("q-dest").value = destination;
    QuoteView.quoteForm();
    const card = $("quote");
    const box = card.getBoundingClientRect();
    if (box.bottom < 80 || box.top > window.innerHeight - 80) {
      card.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }

  static onFormChange(event) {
    if (event.target.name === "mode") {
      QuoteView.fillPorts();
    }
    QuoteView.quoteForm();
  }

  static onQuote(event) {
    event.preventDefault();
    QuoteView.quoteForm();
  }

  /**
   * Read "51.9" or "51,9". Anything else, such as "1,200", becomes NaN, which the quote
   * refuses rather than guessing.
   */
  static decimal(text) {
    return /^\s*\d+([.,]\d{1,2})?\s*$/.test(text) ? Number(text.trim().replace(",", ".")) : Number.NaN;
  }

  /**
   * Quote what the form holds. A refusal keeps the last quote on screen, marked stale.
   */
  static quoteForm() {
    const quote = QuoteView.desk.showQuote({
      originPort: $("q-origin").value,
      destinationPort: $("q-dest").value,
      mode: QuoteView.mode(),
      cargoClass: $("q-class").value,
      grossKg: Number.parseInt($("q-kg").value, 10),
      volumeM3: QuoteView.decimal($("q-m3").value),
    });
    $("quote-error").textContent = quote.ok ? "" : `${quote.reason}${QuoteView.desk.lastQuote ? " The last quote is still shown below." : ""}`;
    $("quote-result").classList.toggle("stale", !quote.ok);
    $("voyage").classList.toggle("stale", !quote.ok);
    return quote;
  }

  static renderQuote() {
    const quote = QuoteView.desk.lastQuote;
    if (!quote) {
      return;
    }
    const voyage = FreightEngine.voyage(quote);
    QuoteView.markLane(voyage);
    QuoteView.renderCard(quote, voyage);
    QuoteView.renderVoyage(quote, voyage);
    $("quote-announce").textContent = `Quoted ${voyage.originPort} to ${voyage.destinationPort}: ${quote.total}, estimated available ${day(voyage.availableDate)}.`;
  }

  static markLane(voyage) {
    const key = `${voyage.mode === "AIR" ? "AIR" : "OCEAN"} ${voyage.originPort} ${voyage.destinationPort}`;
    for (const row of document.querySelectorAll("tr.lane-row")) {
      const active = row.dataset.lane === key;
      row.classList.toggle("active", active);
      row.querySelector(".lane-pick").setAttribute("aria-pressed", String(active));
    }
  }

  static renderCard(quote, voyage) {
    const row = (label, value) => [h("dt", {}, label), h("dd", { class: "mono" }, value)];
    const part = (label, value) => h("div", {}, h("dt", {}, label), h("dd", { class: "mono" }, value));
    const [, carrierName] = quote.carrier.match(/^(.*) \(\w+\)$/);
    const token = quote.quoteToken;
    const copy = h("button", { type: "button", class: "button-outline small", onclick: () => QuoteView.copyToken(copy, token) }, "Copy token");
    $("quote-result").replaceChildren(
      h("div", { class: "quote-ticket" },
        h("p", { class: "ticket-carrier" }, badge(voyage.carrierCode), h("span", {}, carrierName), h("span", { class: "ticket-mode" }, MODE_NAMES[voyage.mode])),
        h("p", { class: "ticket-total mono" }, quote.total),
        h("p", { class: "ticket-sub" }, `${voyage.originPort} → ${voyage.destinationPort} · indicative, valid until ${day(quote.validUntil)}`),
        h("dl", { class: "ticket-split" },
          part("Origin", quote.originCharges),
          part("Main freight", quote.mainFreight),
          part("Destination", quote.destinationCharges))),
      h("dl", { class: "kv" },
        ...row("Equipment", quote.equipment),
        ...row("Sailings", quote.sailings.map(sailing => day(sailing.departure).replace(/^\w+, /, "")).join(" · "))),
      h("div", { class: "token-line" },
        h("code", { class: "mono", title: token }, `${token.slice(0, 30)}…${token.slice(-8)}`),
        copy),
      h("details", { class: "charge-lines" },
        h("summary", {}, `Every charge (${quote.charges.length} lines) and the full token`),
        h("table", { class: "ledger compact" },
          h("tbody", {}, ...quote.charges.map(charge => h("tr", {}, h("td", {}, charge.item, h("span", { class: "row-sub" }, charge.where)), h("td", { class: "num mono" }, charge.amount))))),
        h("p", { class: "fine" }, `Quote ${quote.quoteId}. The token's digest covers every amount; your filing desk checks it.`),
        h("pre", { class: "token mono" }, token)),
    );
  }

  /**
   * Put the quote token on the clipboard, or open the full token when the browser refuses.
   */
  static async copyToken(button, token) {
    try {
      await navigator.clipboard.writeText(token);
      button.textContent = "Copied ✓";
    } catch (error) {
      $("quote-result").querySelector("details").open = true;
      button.textContent = "Select it below";
    }
    setTimeout(() => { button.textContent = "Copy token"; }, 1800);
  }

  /**
   * The voyage schedule strip: cutoff, transit, congestion buffer and availability, with
   * the container fill beside them.
   */
  static renderVoyage(quote, voyage) {
    const air = voyage.mode === "AIR";
    const origin = `${voyage.originPort} ${shortName(voyage.originPort)}`;
    const weekday = day(voyage.cutoffDate).split(",")[0];
    const stage = (cls, label, main, sub) => h("li", { class: `stage ${cls}` },
      h("span", { class: "stage-mark", "aria-hidden": "true" }),
      h("span", { class: "stage-label" }, label),
      h("span", { class: "stage-main" }, main),
      h("span", { class: "stage-sub" }, sub));
    $("voyage").hidden = false;
    $("voyage-strip").replaceChildren(
      h("div", { class: "voyage-route" },
        h("p", { class: "form-no" }, `Voyage schedule · ${voyage.originPort} → ${voyage.destinationPort} · ${MODE_NAMES[voyage.mode]}`),
        h("ol", { class: "voyage-stages" },
          stage("cutoff", origin, `Cutoff ${weekday}`, `${day(voyage.cutoffDate)} · ${air ? "departs" : "sails"} ${day(voyage.departureDate)}`),
          stage("transit", `${voyage.carrierCode} ${voyage.service}`, `${voyage.transitDays} d ${air ? "air" : "sea"} transit`, `Arrives ${day(voyage.arrivalDate)}`),
          stage(`buffer ${quote.congestion.level}`, `${voyage.destinationPort} congestion · ${quote.congestion.level}`, `+${voyage.bufferDays} d buffer`, quote.congestion.note),
          stage("available", `${shortName(voyage.destinationPort)} availability`, `Est. ${day(voyage.availableDate)}`, `${voyage.transitDays + voyage.bufferDays} d after departure`))),
      QuoteView.fillReadout(quote, voyage),
    );
  }

  /**
   * How full the equipment is: a container drawn filled to its cube use, or the
   * chargeable weight for LCL and air.
   */
  static fillReadout(quote, voyage) {
    const load = voyage.load;
    if (!load) {
      const value = voyage.mode === "AIR" ? `${quote.chargeableKg.toLocaleString("en-US")} kg` : `${quote.chargeableKg / 1000} W/M`;
      const note = voyage.mode === "AIR"
        ? `chargeable: the greater of ${quote.grossKg.toLocaleString("en-US")} kg gross and ${quote.volumeM3} m³ at 167 kg/m³`
        : `billed: the greater of ${quote.volumeM3} m³ and ${quote.grossKg / 1000} t, at least 1`;
      return h("div", { class: "voyage-load" },
        h("p", { class: "stage-label" }, voyage.mode === "AIR" ? "Air waybill" : "Consolidation"),
        h("p", { class: "load-value mono" }, value),
        h("p", { class: "stage-sub" }, note));
    }
    const width = 188 * Math.min(100, load.cubePct) / 100;
    const ribs = Array.from({ length: 15 }, (_, index) => s("line", { x1: 18 + index * 12, y1: 8, x2: 18 + index * 12, y2: 48, class: "rib" }));
    return h("div", { class: "voyage-load" },
      h("p", { class: "stage-label" }, `${load.containers} × ${quote.equipment.replace(/^\d+ × /, "")}`),
      s("svg", { class: "box-fill", viewBox: "0 0 200 56", role: "img", "aria-label": `Containers ${load.cubePct}% full by cube` },
        s("rect", { x: 4, y: 4, width: 192, height: 48, rx: 2, class: "shell" }),
        s("rect", { x: 6, y: 6, width, height: 44, class: "cargo" }),
        ...ribs,
        ...[[2, 2], [192, 2], [2, 48], [192, 48]].map(([x, y]) => s("rect", { x, y, width: 6, height: 6, class: "casting" }))),
      h("dl", { class: "load-facts mono" },
        h("dt", {}, `Cube ${load.cubePct}%`), h("dd", {}, `${quote.volumeM3} / ${load.usableM3} m³`),
        h("dt", {}, `Payload ${load.payloadPct}%`), h("dd", {}, `${quote.grossKg.toLocaleString("en-US")} / ${load.maxPayloadKg.toLocaleString("en-US")} kg`)));
  }
}
