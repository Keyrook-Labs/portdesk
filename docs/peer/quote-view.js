// Renders HarborQuote's tariff sheet, congestion board and quote panel. DOM methods only.
import { FreightData } from "./freight-engine.js";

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

const $ = id => document.getElementById(id);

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
    $("lane-rows").replaceChildren(...lanes.ocean.map(lane => h("tr", {},
      h("td", { class: "mono nowrap" }, lane.lane, h("span", { class: "row-sub" }, lane.destinationName)),
      h("td", {}, lane.carrier, h("span", { class: "row-sub" }, lane.service)),
      h("td", { class: "num mono" }, `${lane.transitDays} d`),
      h("td", {}, lane.weeklyCutoff.slice(0, 3)),
      h("td", { class: "num mono" }, lane.ratePer20GP),
      h("td", { class: "num mono" }, lane.ratePer40HC),
      h("td", { class: "num mono" }, lane.ratePer40RF),
      h("td", { class: "num mono" }, lane.bafPer40HC),
      h("td", { class: "num mono" }, lane.lclPerWm),
    )));
    $("surcharge-note").textContent = `Surcharges: reefer plug-in & monitoring ${lanes.surcharges.reeferPerContainer} per 40RF; dangerous goods ${lanes.surcharges.dangerousGoodsPerContainer} per container. Origin THC and B/L fee are charged at origin, terminal handling at destination. Sailings depart two days after the weekly cutoff.`;
    $("air-rows").replaceChildren(...lanes.air.map(lane => h("tr", {},
      h("td", { class: "mono" }, lane.lane, h("span", { class: "row-sub" }, FreightData.PORTS[lane.destinationPort].name)),
      h("td", {}, lane.carrier),
      h("td", { class: "num mono" }, lane.ratePerKg),
      h("td", { class: "num mono" }, `${lane.transitDays} d`),
      h("td", {}, lane.schedule),
    )));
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
    $("q-mode").addEventListener("change", QuoteView.fillPorts);
    $("quote-form").addEventListener("submit", QuoteView.onQuote);
    desk.subscribe(() => QuoteView.renderQuote());
  }

  static fillPorts() {
    const air = $("q-mode").value === "AIR";
    const origins = air ? ["SGN"] : ["VNCLI", "VNHPH"];
    const lanes = air ? FreightData.AIR : FreightData.OCEAN.filter(lane => lane.o === "VNCLI");
    $("q-origin").replaceChildren(...origins.map(code => h("option", { value: code }, `${code} — ${FreightData.PORTS[code].name}`)));
    $("q-dest").replaceChildren(...lanes.map(lane => h("option", { value: lane.d, selected: lane.d === "NLRTM" || lane.d === "AMS" }, `${lane.d} — ${FreightData.PORTS[lane.d].name}`)));
  }

  static onQuote(event) {
    event.preventDefault();
    const quote = QuoteView.desk.showQuote({
      originPort: $("q-origin").value,
      destinationPort: $("q-dest").value,
      mode: $("q-mode").value,
      cargoClass: $("q-class").value,
      grossKg: Number.parseInt($("q-kg").value, 10),
      volumeM3: Number($("q-m3").value),
    });
    $("quote-error").textContent = quote.ok ? "" : quote.reason;
  }

  static renderQuote() {
    const quote = QuoteView.desk.lastQuote;
    if (!quote) {
      return;
    }
    const row = (label, value) => [h("dt", {}, label), h("dd", { class: "mono" }, value)];
    $("quote-result").replaceChildren(
      h("p", { class: "quote-id mono" }, quote.quoteId),
      h("dl", { class: "kv" },
        ...row("Equipment", quote.equipment),
        ...row("Origin", quote.originCharges),
        ...row("Main freight", quote.mainFreight),
        ...row("Destination", quote.destinationCharges),
        ...row("Total", quote.total),
        ...row("Transit", `${quote.transitDays} d + ${quote.congestion.bufferDays} d buffer`),
        ...row("First sailing", quote.sailings[0].departureLabel),
        ...row("Valid until", quote.validUntil)),
      h("p", { class: "fine" }, "Quote token (copy it into your filing desk; its digest covers every amount):"),
      h("pre", { class: "token mono" }, quote.quoteToken),
      h("table", { class: "ledger compact" },
        h("tbody", {}, ...quote.charges.map(charge => h("tr", {}, h("td", {}, charge.item, h("span", { class: "row-sub" }, charge.where)), h("td", { class: "num mono" }, charge.amount))))),
    );
  }
}
