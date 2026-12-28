// The HarborQuote desk: the five reads that the page, its website_* actions and its
// action bridge all call. No DOM here, so the bridge frame and Node tests can import it.
import { FreightEngine } from "./freight-engine.js";

/**
 * The HarborQuote desk: five reads, and the page's own quote panel.
 */
export class QuoteDesk {
  /**
   * :param options: {clock}.
   */
  constructor(options = {}) {
    this.clock = options.clock || (() => new Date());
    this.listeners = new Set();
    this.lastQuote = null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Today as YYYY-MM-DD with its weekday, from the clock each time.
   *
   * :return: {iso, label}.
   */
  today() {
    const now = this.clock();
    return { iso: FreightEngine.iso(now), label: FreightEngine.label(now) };
  }

  /**
   * The lanes, rates and cutoffs, with today's date. Changes nothing.
   *
   * :param args: {originPort?, destinationPort?}.
   * :return: Plain JSON.
   */
  getCarrierLanes(args = {}) {
    const today = this.today();
    return { today: today.iso, todayLabel: today.label, ...FreightEngine.lanes(args) };
  }

  /**
   * Quote one shipment. Changes nothing.
   *
   * :param args: The quote request.
   * :return: The quote, or a refusal.
   */
  quoteFreightShipment(args) {
    return FreightEngine.quote(args, this.clock());
  }

  /**
   * Congestion buffers. Changes nothing.
   *
   * :param args: {port?}.
   * :return: Plain JSON, or a refusal.
   */
  checkPortCongestion(args = {}) {
    return FreightEngine.congestion(args.port);
  }

  /**
   * Quote one shipment and lay it out as a voyage. Changes nothing.
   *
   * :param args: The quote request, plus hsCodes: the booking manifest's HS codes.
   * :return: The quote's total and token with its dates and container fill, or a refusal.
   */
  quoteVoyage(args) {
    const { hsCodes = [], ...request } = args;
    const bad = hsCodes.find(code => !/^\d{4}\.?\d{2}$/.test(code));
    if (bad !== undefined) {
      return { ok: false, reason: `${bad} is not a six-digit HS code.`, field: "hsCodes" };
    }
    const quote = this.quoteFreightShipment(request);
    if (!quote.ok) {
      return quote;
    }
    const { cutoffDate, departureDate, transitDays, arrivalDate, bufferDays, availableDate, load } = FreightEngine.voyage(quote);
    return {
      ok: true,
      quoteId: quote.quoteId,
      lane: quote.lane,
      carrier: quote.carrier,
      equipment: quote.equipment,
      total: quote.total,
      totalCents: quote.totalCents,
      voyage: { cutoffDate, departureDate, transitDays, arrivalDate, bufferDays, availableDate },
      load: load,
      manifestHsCodes: hsCodes,
      validUntil: quote.validUntil,
      quoteToken: quote.quoteToken,
    };
  }

  /**
   * Who pays which freight charges under FOB, CIF and DDP. Changes nothing.
   *
   * :param args: The quote request.
   * :return: The split of this shipment's freight total, or a refusal.
   */
  compareIncoterms(args) {
    const quote = this.quoteFreightShipment(args);
    if (!quote.ok) {
      return quote;
    }
    return {
      ok: true,
      quoteId: quote.quoteId,
      lane: quote.lane,
      equipment: quote.equipment,
      freightTotal: quote.total,
      freightTotalCents: quote.totalCents,
      incoterms: FreightEngine.compareIncoterms(quote),
      notPriced: "Cargo insurance, import duties and VAT: HarborQuote receives no goods value.",
      validUntil: quote.validUntil,
    };
  }

  /**
   * Quote from the page's own form and show it in the quote panel. Page only.
   *
   * :param args: The quote request.
   * :return: The quote, or a refusal.
   */
  showQuote(args) {
    const quote = this.quoteFreightShipment(args);
    if (quote.ok) {
      this.lastQuote = quote;
      for (const listener of this.listeners) {
        listener(this);
      }
    }
    return quote;
  }
}

