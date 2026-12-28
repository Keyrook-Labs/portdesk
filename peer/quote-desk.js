// The HarborQuote desk: the three reads that the page, its website_* actions and its
// action bridge all call. No DOM here, so the bridge frame and Node tests can import it.
import { FreightEngine } from "./freight-engine.js";

/**
 * The HarborQuote desk: three reads, and the page's own quote panel.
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

