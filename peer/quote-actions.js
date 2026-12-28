// HarborQuote's five read actions, defined once. site-actions.js registers them for the
// page (local-only) and bridge/bridge-actions.js for other agent sites (bridge, every
// origin), so the names, schemas and descriptions are identical on both paths.
import { FreightData } from "./freight-engine.js";

const SEA_AND_AIR = Object.keys(FreightData.PORTS);
const ORIGINS = Object.entries(FreightData.PORTS).filter(([, port]) => port.country === "VN").map(([code]) => code);
const DESTINATIONS = Object.entries(FreightData.PORTS).filter(([, port]) => port.country !== "VN").map(([code]) => code);

// The fields that describe one shipment, shared by every action that quotes it.
const SHIPMENT = {
  originPort: { type: "string", enum: ORIGINS, description: "VNCLI or VNHPH for ocean, SGN for air." },
  destinationPort: { type: "string", enum: DESTINATIONS, description: "Destination port or airport code." },
  mode: { type: "string", enum: ["OCEAN", "LCL", "AIR"], description: "OCEAN is full containers." },
  cargoClass: { type: "string", enum: ["general", "dangerous", "chilled", "frozen"], description: "Cargo class." },
  grossKg: { type: "integer", minimum: 1, maximum: 500000, description: "Total gross weight in kg." },
  volumeM3: { type: "number", minimum: 0.01, maximum: 2000, description: "Total volume in m³." },
  equipment: { type: "string", enum: ["auto", "20GP", "40HC", "40RF"], description: "Container type for OCEAN; default auto." },
};
const SHIPMENT_REQUIRED = ["originPort", "destinationPort", "mode", "cargoClass", "grossKg", "volumeM3"];

/**
 * Build the action definitions over a QuoteDesk.
 */
export class QuoteActions {
  /**
   * :param desk: A QuoteDesk.
   * :param sharing: {} for the page, or {availability, callerOrigins} for the bridge.
   * :return: The five definitions.
   */
  static definitions(desk, sharing = {}) {
    return [
      {
        name: "get_carrier_lanes",
        description: "Read HarborQuote's tariff sheet: ocean lanes from VNCLI and VNHPH with carrier, service, transit days, weekly cutoff and rates per 20GP, 40HC and 40RF, LCL per W/M, the SGN air rate card, surcharges, Incoterms notes and today's date. Changes nothing. Call it before answering about lanes, rates or schedules.",
        effect: "read",
        ...sharing,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            originPort: { type: "string", enum: ORIGINS, description: "Origin port or airport code." },
            destinationPort: { type: "string", enum: DESTINATIONS, description: "Destination port or airport code." },
          },
        },
        execute: args => desk.getCarrierLanes(args),
      },
      {
        name: "quote_freight_shipment",
        description: "Quote one shipment: equipment and container count, every charge split into origin, main freight and destination, transit, congestion buffer, the next three sailings or flights, validity, and the quoteToken. Give the quoteToken exactly as returned: filing desks check its digest. Ocean modes use port codes (VNCLI, NLRTM), AIR uses airport codes (SGN, AMS). Changes nothing; does not book space.",
        effect: "read",
        ...sharing,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: SHIPMENT_REQUIRED,
          properties: SHIPMENT,
        },
        execute: args => desk.quoteFreightShipment(args),
      },
      {
        name: "check_port_congestion",
        description: "Read the congestion level, buffer days and note for one destination port or airport, or for all of them. Changes nothing.",
        effect: "read",
        ...sharing,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            port: { type: "string", enum: SEA_AND_AIR.filter(code => FreightData.CONGESTION[code]), description: "Port or airport code; leave out for all." },
          },
        },
        execute: args => desk.checkPortCongestion(args),
      },
      {
        name: "quote_voyage",
        description: "Quote one shipment as a voyage: cutoff, departure, arrival, congestion buffer, availability date, container fill and the quoteToken. hsCodes are the booking manifest's HS codes. Changes nothing; does not book space.",
        effect: "read",
        ...sharing,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: SHIPMENT_REQUIRED,
          properties: {
            ...SHIPMENT,
            hsCodes: { type: "array", maxItems: 12, items: { type: "string", maxLength: 7 }, description: "Six-digit HS codes, such as 0306.17." },
          },
        },
        execute: args => desk.quoteVoyage(args),
      },
      {
        name: "compare_incoterms",
        description: "Split one shipment's freight charges between seller and buyer under FOB, CIF and DDP. Freight only: no goods value, insurance, duties or VAT. Changes nothing.",
        effect: "read",
        ...sharing,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: SHIPMENT_REQUIRED,
          properties: SHIPMENT,
        },
        execute: args => desk.compareIncoterms(args),
      },
    ];
  }
}
