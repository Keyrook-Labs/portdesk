// The action PortDesk shares with other agent sites, through its action bridge. The
// bridge frame has no page, so this imports only the tariff engine and its data, never
// app.js: no filing, no vault and no visitor state can reach a caller.
import { CustomsEngine } from "../customs-engine.js";
import { CustomsData } from "../customs-data.js";

/**
 * Shares PortDesk's public tariff look-up with every agent site.
 */
class BridgeActions {
  /**
   * The HS look-up returns only the public tariff schedule, the same facts the page's
   * duty table shows, so it is shared with every site.
   */
  static EVERY_SITE = ["*"];

  /**
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.classifyAction());
  }

  static classifyAction() {
    return {
      // Same name and input as the page's action, so the network's instructions fit both.
      name: "classify_and_calculate_duties",
      description: "Look up one SKU's HS code, MFN and agreement duty rates, the rate that applies, duty on the goods value, valuation basis, import VAT, customs fees and required documents for a destination. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["sku"],
        properties: {
          sku: { type: "string", enum: CustomsData.skuIds(), description: "SKU id from the catalog." },
          destination: { type: "string", enum: CustomsData.destinationIds(), description: "US, EU, JP, SG or GB. Defaults to EU." },
          quantity: { type: "integer", minimum: 1, maximum: 100000, description: "Units, default 1." },
          claimPreference: { type: "boolean", description: "Claim the trade-agreement rate when lower. Default true." },
        },
      },
      execute: args => CustomsEngine.classify(args.sku, args.destination || "EU", args.quantity === undefined ? 1 : args.quantity, args.claimPreference !== false),
    };
  }
}

export const registerActions = BridgeActions.registerActions;
