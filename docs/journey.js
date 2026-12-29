// PortDesk's four-step clearance journey: which steps are done, which comes next and what
// the visitor does there. A pure function of the public export state, so the page and the
// tests share one set of rules. No DOM here and no private values.

/**
 * The clearance journey over Form PD-1.
 */
export class ClearanceJourney {
  /**
   * :param state: The result of ClearanceDesk.getExportState().
   * :return: {steps: [{id, number, title, done, tone, status, ref, hint}], next}. The tone
   *   is "done", "todo", "warn" (stale quote), "locked", "ready" or "sealed"; next is the
   *   id of the step to work on (the seal once the filing is sealed).
   */
  static steps(state) {
    const sealed = state.status === "sealed" && Boolean(state.seal);
    const quote = state.freightQuote;
    const onFile = state.documents.filter(doc => doc.onFile).length;
    const total = state.documents.length;
    const missing = total - onFile;
    // A sealed filing was complete when it was signed, even if its quote has since expired.
    const cargoDone = sealed || (state.lines.length > 0 && !state.shipment.problem);
    const quoteDone = sealed || Boolean(quote && quote.fitsFiling);
    const docsDone = sealed || (total > 0 && missing === 0);
    const ready = !sealed && cargoDone && quoteDone && docsDone;
    const codes = [...new Set(state.lines.map(line => line.hsCode))];

    const cargo = {
      id: "cargo",
      title: "Cargo & HS",
      done: cargoDone,
      tone: cargoDone ? "done" : "todo",
      status: cargoDone ? `${state.lines.length} ${state.lines.length === 1 ? "line" : "lines"} classified` : "No cargo yet",
      ref: codes.length > 2 ? `${codes.length} HS codes` : codes.join(" · ") || "add a SKU",
      hint: sealed
        ? "The sealed manifest lists each cargo line with its HS code."
        : cargoDone
          ? "Each cargo line carries its HS code. You can change quantities until you seal."
          : "Add cargo lines. PortDesk classifies each SKU to its HS code.",
    };

    const bridged = quote?.provenance.status === "bridge-verified";
    let quoteHint = "Press Request quote, or run the Cross-Origin Wire handshake and attach its quote. A consent card asks you first.";
    if (quoteDone && bridged) {
      quoteHint = "HarborQuote's bridge sent this quote in this session, and it fits the cargo.";
    } else if (quoteDone) {
      quoteHint = sealed
        ? "The seal records this quote as format and digest checked only."
        : "This quote fits the cargo and passes its checksum, but did not come over HarborQuote's bridge in this session. Press Request quote to fetch it live.";
    } else if (quote) {
      quoteHint = "This quote no longer fits the filing; the Freight card says why. Press Request quote for a new one.";
    }
    const freight = {
      id: "freight",
      title: "Freight Quote",
      done: quoteDone,
      tone: quoteDone ? "done" : quote ? "warn" : "todo",
      status: quoteDone ? (bridged ? "Bridge-Verified" : "Digest Checked") : quote ? "Stale quote" : "Pending",
      ref: quote ? `HQ-…-${quote.quoteId.split("-").pop()}` : "from HarborQuote",
      hint: quoteHint,
    };

    const documents = {
      id: "documents",
      title: "Compliance Docs",
      done: docsDone,
      tone: docsDone ? "done" : "todo",
      status: `${onFile} / ${total} on file`,
      ref: docsDone ? "all attested" : `${missing} to tick`,
      hint: docsDone
        ? "Every required document is marked on file."
        : `Tick ${missing === 1 ? "the last document" : `the ${missing} remaining documents`} you hold. Only you can; the assistant cannot.`,
    };

    const review = state.complianceReview;
    const held = !sealed && Boolean(review?.onHold);
    const waiting = !sealed && !held && review?.status === "submitted" && !review.changedSinceSubmission;
    let sealHint = "Sealing unlocks when cargo, quote and documents are complete.";
    if (sealed) {
      sealHint = review?.status === "approved"
        ? "Filing sealed and countersigned by the Compliance Approver."
        : "Filing sealed. Verify the signature, download the certificate or print Form PD-1.";
    } else if (held) {
      sealHint = "The Compliance Approver held this filing. Address the reason, then submit it for approval again.";
    } else if (waiting) {
      sealHint = "Submitted. Switch to Compliance Approver at the top of the page to countersign or hold it.";
    } else if (ready) {
      sealHint = "Type the declarant's name, then Seal filing, or Submit for Approval to have the Compliance Approver countersign. A dialog asks you to confirm before anything is signed.";
    }
    const seal = {
      id: "seal",
      title: "Cryptographic Seal",
      done: sealed,
      tone: sealed ? "sealed" : held ? "warn" : ready ? "ready" : "locked",
      status: sealed ? "Sealed" : held ? "Held by approver" : waiting ? "Awaiting approval" : ready ? "Ready to seal" : "After steps 1–3",
      ref: sealed ? state.seal.filingId : "ECDSA P-256",
      hint: sealHint,
    };

    const steps = [cargo, freight, documents, seal].map((step, index) => ({ number: index + 1, ...step }));
    const next = steps.find(step => !step.done) || steps[steps.length - 1];
    return { steps, next: next.id };
  }
}
