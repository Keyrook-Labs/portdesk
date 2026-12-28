// Destination-currency settlement for PortDesk: the European Central Bank's daily
// reference rates from Frankfurter (public, CORS-enabled, no key), with a labelled
// reference fallback when the request fails or times out. Never claims a rate is live
// unless it came back from the API.
// No DOM and no private values here: the engine, the bridge and the tests import it.

/**
 * USD to EUR, JPY, GBP and SGD rates, and money formatting in each currency.
 * Amounts in and out are integers in each currency's minor unit (cents, pence, yen).
 */
export class FxRates {
  static URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,JPY,GBP,SGD";
  static TIMEOUT_MS = 4000;
  static SYMBOLS = ["EUR", "JPY", "GBP", "SGD"];

  // The currency a destination's customs authority settles duty and import VAT in.
  static CURRENCY_BY_DESTINATION = { US: "USD", EU: "EUR", JP: "JPY", SG: "SGD", GB: "GBP" };

  static CURRENCIES = {
    USD: { symbol: "$", decimals: 2 },
    EUR: { symbol: "€", decimals: 2 },
    JPY: { symbol: "¥", decimals: 0 },
    GBP: { symbol: "£", decimals: 2 },
    SGD: { symbol: "S$", decimals: 2 },
  };

  // ECB reference rates for 24 Dec 2026, used only when the live request fails. The page
  // labels them "Reference fallback rates (offline)", never as live.
  static FALLBACK = Object.freeze({
    source: "fallback",
    date: "2026-12-24",
    rates: Object.freeze({ USD: 1, EUR: 0.93502, JPY: 161.95, GBP: 0.78278, SGD: 1.2991 }),
    reason: "Live rates not fetched yet.",
  });

  // The snapshot the page and the read actions use now. Starts as the fallback.
  static current = { ...FxRates.FALLBACK, pending: true };
  static listeners = new Set();

  /**
   * Read a Frankfurter /latest response.
   *
   * :param json: The parsed response body.
   * :return: {ok: true, snapshot} or {ok: false, reason}.
   */
  static parse(json) {
    if (!json || typeof json !== "object" || json.base !== "USD") {
      return { ok: false, reason: "The rate response is not based on USD." };
    }
    if (typeof json.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(json.date)) {
      return { ok: false, reason: "The rate response has no valid date." };
    }
    const rates = { USD: 1 };
    for (const symbol of FxRates.SYMBOLS) {
      const value = json.rates?.[symbol];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return { ok: false, reason: `The rate response has no valid ${symbol} rate.` };
      }
      rates[symbol] = value;
    }
    return { ok: true, snapshot: { source: "live", date: json.date, rates: rates, reason: null } };
  }

  /**
   * Fetch today's ECB rates, or fall back to the reference rates on any failure.
   *
   * :param options: {fetchImpl, timeoutMs}.
   * :return: A promise of the snapshot: {source: "live"|"fallback", date, rates, reason}.
   */
  static async fetchLatest(options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
    const timeoutMs = options.timeoutMs ?? FxRates.TIMEOUT_MS;
    if (!fetchImpl) {
      return { ...FxRates.FALLBACK, reason: "This environment cannot fetch." };
    }
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });
    try {
      const request = (async () => {
        const response = await fetchImpl(FxRates.URL, { signal: controller.signal, headers: { Accept: "application/json" } });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      })();
      const parsed = FxRates.parse(await Promise.race([request, timeout]));
      return parsed.ok ? parsed.snapshot : { ...FxRates.FALLBACK, reason: parsed.reason };
    } catch (error) {
      return { ...FxRates.FALLBACK, reason: `Live ECB rates unavailable: ${error.message}.` };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fetch once and make the result the current snapshot, then tell the listeners.
   *
   * :param options: As for fetchLatest.
   * :return: A promise of the new snapshot.
   */
  static async load(options = {}) {
    FxRates.current = await FxRates.fetchLatest(options);
    for (const listener of FxRates.listeners) {
      listener(FxRates.current);
    }
    return FxRates.current;
  }

  /**
   * :param listener: Called with each new snapshot.
   * :return: An unsubscribe function.
   */
  static subscribe(listener) {
    FxRates.listeners.add(listener);
    return () => FxRates.listeners.delete(listener);
  }

  /**
   * The source badge text.
   *
   * :param snapshot: A snapshot.
   * :return: "Live ECB rates · YYYY-MM-DD" or the fallback label.
   */
  static label(snapshot = FxRates.current) {
    if (snapshot.source === "live") {
      return `Live ECB rates · ${snapshot.date}`;
    }
    return snapshot.pending ? "Reference fallback rates (fetching live ECB…)" : "Reference fallback rates (offline)";
  }

  /**
   * Convert US cents to the minor unit of a currency, rounded half up.
   *
   * :param cents: US cents.
   * :param currency: USD, EUR, JPY, GBP or SGD.
   * :param snapshot: A snapshot.
   * :return: An integer in the currency's minor unit.
   */
  static convert(cents, currency, snapshot = FxRates.current) {
    const { decimals } = FxRates.CURRENCIES[currency];
    const major = (cents / 100) * snapshot.rates[currency];
    return Math.round(major * 10 ** decimals);
  }

  /**
   * Format a minor-unit amount, such as "€19,846.20 EUR" or "¥3,456,000 JPY".
   *
   * :param minor: An integer in the currency's minor unit.
   * :param currency: USD, EUR, JPY, GBP or SGD.
   * :return: The formatted amount with its ISO code.
   */
  static format(minor, currency) {
    const { symbol, decimals } = FxRates.CURRENCIES[currency];
    const sign = minor < 0 ? "−" : "";
    const abs = Math.abs(Math.round(minor));
    const unit = 10 ** decimals;
    const whole = Math.floor(abs / unit).toLocaleString("en-US");
    const fraction = decimals ? `.${String(abs % unit).padStart(decimals, "0")}` : "";
    return `${sign}${symbol}${whole}${fraction} ${currency}`;
  }

  /**
   * Convert US cents and format them in a currency.
   *
   * :param cents: US cents.
   * :param currency: The target currency.
   * :param snapshot: A snapshot.
   * :return: The formatted amount.
   */
  static money(cents, currency, snapshot = FxRates.current) {
    return FxRates.format(FxRates.convert(cents, currency, snapshot), currency);
  }

  /**
   * The public FX facts for a destination, for the read actions.
   *
   * :param destination: A destination key.
   * :param snapshot: A snapshot.
   * :return: {currency, rateFromUsd, source, label, date, provider}.
   */
  static describe(destination, snapshot = FxRates.current) {
    const currency = FxRates.CURRENCY_BY_DESTINATION[destination] || "USD";
    return {
      currency: currency,
      rateFromUsd: snapshot.rates[currency],
      source: snapshot.source,
      label: FxRates.label(snapshot),
      date: snapshot.date,
      provider: "European Central Bank reference rates via api.frankfurter.dev",
      note: snapshot.source === "live" ? "ECB rates are set once a working day around 16:00 CET; customs authorities apply their own published exchange rate." : snapshot.reason,
    };
  }
}
