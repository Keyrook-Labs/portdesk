// Registers PortDesk's operations with the agent runtime. agent-manifest.json loads this
// module through "actions.module". Only the names in "actions.agentTools" become model
// tools, called website_<name>. Each action wraps an App.page method that the page's own
// buttons call too; no business rule lives in this file.
import { App, ClearanceDesk } from "./app.js";
import { CustomsData } from "./customs-data.js";

/**
 * PortDesk's five website actions.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.classifyAction());
    actions.register(SiteActions.cargoAction());
    actions.register(SiteActions.previewAction());
    actions.register(SiteActions.sealAction());
  }

  static readStateAction() {
    return {
      name: "get_export_state",
      description: "Read the draft filing: today's date, version, destination, Incoterm, cargo lines, shipment weight and volume, the attached freight quote, the documents checklist, the seal, the catalog of SKUs, the HarborQuote request text and partnerLinks for all four sites, the destination-currency settlement with its exchange rate and source (live ECB or reference fallback), the FOB/CIF/DDP comparison once a quote is attached, the trade-agreement saving against MFN, the compliance review status (submitted, held or approved), and what PortDesk cannot do. Private costs, margin and tax ID are never included. Call it before answering about the filing, and again in each turn that needs it: the visitor also uses the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getExportState(),
    };
  }

  static classifyAction() {
    return {
      name: "classify_and_calculate_duties",
      description: "Look up one SKU's HS code, MFN and agreement duty rates, the rate that applies, duty on the goods value, valuation basis, import VAT, customs fees, required documents and the duty in the destination currency with its exchange-rate source for a destination. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["sku"],
        properties: {
          sku: { type: "string", enum: ClearanceDesk.catalogIds(), description: "SKU id from the catalog." },
          destination: { type: "string", enum: CustomsData.destinationIds(), description: "US, EU, JP, SG or GB. Defaults to the filing's destination." },
          quantity: { type: "integer", minimum: 1, maximum: 100000, description: "Units, default 1." },
          claimPreference: { type: "boolean", description: "Claim the trade-agreement rate when lower. Default true." },
        },
      },
      execute: args => App.page.classifyAndCalculateDuties(args),
    };
  }

  static cargoAction() {
    return {
      name: "add_or_update_cargo",
      description: "Call it only when the visitor asks for a change. Sets SKU quantities on the bill-of-lading manifest (0 removes a line; other lines stay), the destination, the Incoterm, the agreement-rate claim, or attaches a HarborQuote freight quote token exactly as HarborQuote gave it. Checks everything before changing anything. Returns the new version and state, or ok false with a reason. Cannot mark documents on file.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          lines: {
            type: "array",
            maxItems: 12,
            description: "SKU quantities to set.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["sku", "quantity"],
              properties: {
                sku: { type: "string", enum: ClearanceDesk.catalogIds(), description: "SKU id." },
                quantity: { type: "integer", minimum: 0, maximum: 100000, description: "New total units; 0 removes." },
              },
            },
          },
          destination: { type: "string", enum: CustomsData.destinationIds(), description: "Destination market." },
          incoterm: { type: "string", enum: ["FOB", "CIF", "DDP"], description: "Incoterm 2020 rule." },
          claimPreference: { type: "boolean", description: "Claim trade-agreement rates." },
          freightQuoteToken: { type: "string", minLength: 4, maxLength: 300, description: "The quoteToken from HarborQuote, starting HQ1., copied exactly." },
          clearFreightQuote: { type: "boolean", description: "Remove the attached freight quote." },
        },
      },
      execute: args => App.page.addOrUpdateCargo(args),
    };
  }

  static previewAction() {
    return {
      name: "preview_clearance_filing",
      description: "Check the filing before sealing: duties line by line, customs fees, import VAT, freight, what the exporter pays under the Incoterm (totalPayable and totalPayableUsd), the version, documents still missing, and the private margin guardrail as pass or warn only. Changes nothing.",
      effect: "read",
      slyData: { writes: ["private_margin_check"] },
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.previewClearanceFiling(),
    };
  }

  static sealAction() {
    return {
      name: "seal_customs_filing",
      description: "Seal the filing with an ECDSA P-256 pre-clearance certificate signed in the browser. Cannot be undone. First ask for the declarant's full name. In the turn you call it, first call website_preview_clearance_filing and wait for its result: pass its version and totalPayableUsd, and seal only when ready is true. The browser asks the visitor to confirm. Refuses a stale version or a changed total.",
      effect: "irreversible",
      slyData: { writes: ["private_seal_ledger"] },
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "expectedTotalPayableUsd", "declarantName"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1, description: "version from website_preview_clearance_filing in this turn." },
          expectedTotalPayableUsd: { type: "number", minimum: 0, description: "totalPayableUsd from that preview." },
          declarantName: { type: "string", minLength: 2, maxLength: 80, description: "The declarant's full name, from the visitor (2 to 80 characters)." },
          acknowledgeMarginWarning: { type: "boolean", description: "True only if the visitor accepts a margin guardrail warning." },
        },
      },
      execute: args => App.page.sealCustomsFiling(args),
    };
  }
}

export const registerActions = SiteActions.registerActions;
