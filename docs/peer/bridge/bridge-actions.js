// The reads HarborQuote shares with every agent site, through its action bridge. The
// bridge frame has no page, so this uses a fresh QuoteDesk on today's clock. The three
// reads return only the public tariff sheet, the congestion board and quotes computed
// from it, the same facts this site's page shows, so callerOrigins is "*".
import { QuoteDesk } from "../quote-desk.js";
import { QuoteActions } from "../quote-actions.js";

/**
 * Shares the tariff sheet, quotes and congestion board with any calling site.
 */
class BridgeActions {
  static EVERY_SITE = ["*"];

  /**
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    const desk = new QuoteDesk();
    for (const definition of QuoteActions.definitions(desk, { availability: "bridge", callerOrigins: BridgeActions.EVERY_SITE })) {
      actions.register(definition);
    }
  }
}

export const registerActions = BridgeActions.registerActions;
