// Registers HarborQuote's reads for its own page. agent-manifest.json loads this module
// through "actions.module"; the names in "actions.agentTools" become website_* tools.
import { App } from "./app.js";
import { QuoteActions } from "./quote-actions.js";

/**
 * Registers the page's three reads on App.page.
 *
 * :param actions: The runtime registry facade with a register(definition) method.
 */
export function registerActions(actions) {
  for (const definition of QuoteActions.definitions(App.page)) {
    actions.register(definition);
  }
}
