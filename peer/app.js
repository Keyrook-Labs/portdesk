// HarborQuote page script. It creates App.page, which the page's own quote form and the
// website_* actions both call. The bridge uses QuoteDesk directly, without this page.
import { QuoteDesk } from "./quote-desk.js";

/**
 * Holds the one page object.
 */
export class App {
  static page = new QuoteDesk();
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.body) {
  const { QuoteView } = await import("./quote-view.js");
  QuoteView.mount(App.page);
}
