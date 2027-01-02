# PortDesk v2.12.1 & HarborQuote

> **Built by [Keyrook Labs](https://github.com/Keyrook-Labs)** · **Live Two-Origin HTTPS Demo:** [PortDesk (`github.io`)](https://keyrook-labs.github.io/portdesk/) ↔ [HarborQuote Peer (`pages.dev`)](https://harborquote-peer.pages.dev/) · **[Open Freight Peer `/join.html`](https://keyrook-labs.github.io/portdesk/join.html)** · **[30-Second Judge Fast-Path](JUDGE.md)**

**Officially Merged in Cognizant AI Labs OAW Directory (`PR #481`) · `100/100 PASS (17/17, 0 WARN)` across all 4 live HTTPS origins · `4`-Partner Multi-Team Connections Map Mesh (`4/4 reachable · 1 mutual · 1 provider · PASS`) · `218/218` tests PASS.**

## Visual Showcase

| Form PD-1 Export Desk + 3-Origin Corridor SVG | Spec Auditor (`oaw-audit v2.6`) 17-Check Heatmap |
| :---: | :---: |
| ![PortDesk graphic-first export desk with 3-origin corridor SVG, Bill of Lading, and sly_data firewall](docs_dev/screenshot-graphic-overhaul-v29.png) | ![oaw-audit v2.6 Spec Auditor showing 17-check C01-C17 green conformance heatmap strip and live peer comparisons](docs_dev/screenshot-auditor-v212.png) |
| Zero-key deterministic replay, 4-partner Connections Map federation (`HarborQuote`, `BeaconGrid`, `ClearRemit Desk`, `TariffBeacon`), `sly_data` firewall (`0 LEAKED`), and Blind Compliance Approver. | Live `C01–C17` heatmap strip, 4-Site Suite (`PR #481`), SARIF 2.1.0, and 1-click comparisons vs `Agent SRI`, `ClearRemit`, `LandedDesk (#514)`, `ClearPort (#501)`, `TariffBridge (#502)`, `FieldSense (#500)`, `SymbioMesh (#490)`, `VeriMesh (#495)`. |

| Open Freight Peer Protocol (`/join.html`) | Schedule D FOB/CIF/DDP Cost-Burden Split Bars |
| :---: | :---: |
| ![PortDesk Open Freight Peer Protocol (/join.html) 5-check live compatibility tester and JSON readiness export](docs_dev/screenshot-join-v212.png) | ![Schedule D interactive FOB/CIF/DDP Seller vs Buyer cost-burden split bars and live ECB multi-currency ledger](docs_dev/screenshot-incoterm-v211.png) |
| Any third-party freight forwarder tests compatibility (`FP-1`–`FP-5`) live in-browser and exports `portdesk.peer-readiness/v1` JSON. | 1-click FOB / CIF / DDP stacked Exporter vs Buyer burden bars (`1% → 23% → 100%`) plus live ECB FX & stress sandbox. |

Two linked Open Agentic Websites for a Vietnamese seafood exporter, plus **oaw-audit**, a
conformance and privacy-boundary auditor for any Open Agentic Website.

- **PortDesk** (`site/`) is an export clearance desk at Cat Lai, Ho Chi Minh City. It
  classifies cargo by HS code, estimates duties, fees and import VAT by destination and
  Incoterm, attaches a freight quote and seals a signed pre-clearance filing
  (ECDSA P-256 over a SHA-256 manifest digest).
  - **Four export lanes, one click each.** Form PD-1 loads seafood to Rotterdam (EVFTA,
    € EUR, one 40′ reefer), tuna and squid to Tokyo (CPTPP, ¥ JPY, 9-day sailing), prawns
    to Felixstowe (UKVFTA, £ GBP, 33 days, split across two reefers) or a thin-margin
    squid order to Los Angeles under DDP (USD). That last lane is a stress test: the
    private margin check turns to an amber **Below floor**, while the privacy card shows
    that a quote request sends HarborQuote six cargo fields and the model gets only “warn”.
  - **Four-step clearance journey and container load gauge.** Cargo & HS → Freight Quote →
    Compliance Docs → Cryptographic Seal, with payload and cube against one box and a
    split alert when the cargo needs another.
  - **Destination-currency settlement.** `site/fx-rates.js` fetches the European Central
    Bank's daily reference rates from `api.frankfurter.dev` (public, no key, 4 s timeout).
    The Duties & landed cost ledger shows each amount in USD and in EUR, JPY, SGD or GBP,
    with a source badge: `Live ECB rates · YYYY-MM-DD`, or `Reference fallback rates
    (offline)` when the request fails. `get_export_state` and
    `classify_and_calculate_duties` return the rate and its source.
  - **Decision matrix.** Once a freight quote is attached, FOB, CIF and DDP sit side by
    side: what the exporter pays, what the buyer pays on top of the invoice, and the total
    landed cost. Choosing a column switches the filing's Incoterm.
  - **Agreement saving.** The desk prices the same cargo at MFN and at the EVFTA, CPTPP,
    ATIGA or UKVFTA rate and states the difference, such as "Claiming EVFTA (EUR.1 / REX)
    saves $22,197.25 in EU import duties vs MFN 12% / 18%".
- **HarborQuote** (`peer/`) is a maritime freight and Incoterms desk. It publishes ocean
  lanes, an air rate card and port congestion, draws each quote as a voyage schedule
  (cutoff, transit, congestion buffer, availability), and shares five read-only actions
  with any site through its action bridge.
- **Publisher attestation.** Both sites sign their agent files with ECDSA P-256. A header
  pill verifies the signature in your browser, and BeaconGrid's prober scores both hosted
  builds 100/100 **Attested** ([details](#publisher-attestation)).
- **oaw-audit** (`tools/oaw-audit/`) runs 17 checks (`C01–C17`) on a local folder or a live URL,
  validating against the Open Agentic Web reference runtime and action-bridge profile
  ([MVP 0.3](#mvp-profile-03-conformance)). PortDesk also runs it in the browser from
  its **Spec Auditor** drawer, with one-click chips for PortDesk, HarborQuote
  (`harborquote-peer.pages.dev`), BeaconGrid (`keyrook-labs.github.io`) and Fieldcraft
  (`fieldcraft-optical.pages.dev`). Each result can be shared as a
  [link that re-runs it](#new-in-v18) and as a README badge.

Each site's assistant is a Neuro SAN agent network that runs in the visitor's browser on
the visitor's own LLM key. Both sites are static files with no backend.

## What's new in v2.9.0

- **Three-origin trade corridor.** The Cross-Origin Wire maps PortDesk, HarborQuote and BeaconGrid even with the wire log collapsed. The diagram follows consent, active checks and guard results.
- **Privacy firewall.** The freight ledger shows the public field count beside the private vault. **Test Leak** and **Test Injection** open their evidence in the wire panel with one click.

![PortDesk trade corridor and privacy firewall above the fold at 1280 × 800](docs_dev/screenshot-corridor-v29.png)

## What's new in v2.8.0

- **`oaw-audit 2.6.0` Check `C17` (BYOK Client-Direct Key Hygiene & Zero-Proxy Rule).** Automates the Open Agentic Web Challenge's core API-key security rule (visitor LLM keys must go straight to the provider/router, never proxied through the site's own origin): verifies HTTPS `llm_router.byok_router`, flags same-origin key proxies, relative router paths, `mock: true` routers, and agent tool parameters attempting to collect raw `apiKey`, `password`, `cvv`, or `privateKey` fields. PortDesk and HarborQuote pass all **17/17 checks (`100/100 PASS, 0 WARN`)**.
- **OASIS SARIF 2.1.0 CI Export (`--sarif` & `Download SARIF`).** Export `oaw-audit` results straight into GitHub Code Scanning / CI via `node tools/oaw-audit/cli.mjs site --sarif` or click **Download SARIF** inside PortDesk's Spec Auditor drawer.
- **Directed Partner Mesh Topology SVG (`#audit-mesh-svg` & `Export SVG`).** Clicking **Verify Partner Mesh** inside Spec Auditor now renders an inline architectural SVG federation graph (`meshToSvg()`) showing the audited origin (`100/100`), color-coded directed edges (`MUTUAL ↔`, least-privilege `PROVIDER →`, `ONE-WAY →`), and 1-click **Export SVG** alongside **Copy Mesh Markdown** and **Download (.md)**.

![PortDesk v2.8.0 Spec Auditor (oaw-audit 2.6, 17/17 C01–C17 PASS with Download SARIF) and live Directed Partner Mesh Topology SVG showing HarborQuote as a closed least-privilege provider](docs_dev/screenshot-auditor-c17-v28.png)

## What's new in v2.7.0

- **`oaw-audit 2.5.0` Check `C16` (Publisher Attestation & Cryptographic Integrity).** Verifies `attestation.json` (`agentify-dom/attestation/v1`) directly inside `oaw-audit` using zero-dependency Web Crypto (`ECDSA P-256` signature, canonical `keyFingerprint`, SHA-256 digests of every attested file, and HTTPS origin binding to reject cross-origin replay). PortDesk and HarborQuote pass all **16/16 checks (`100/100 PASS, 0 WARN`)**.
- **Least-Privilege Provider Mesh Verdict & 1-Click Export.** `--mesh` and the Spec Auditor drawer now classify closed read-only service peers (`peer_policy.mode: "closed"`, `allowed_peers: []`, declared action bridge — e.g. HarborQuote) as **`provider`** (reporting **`PASS`** instead of flagging least-privilege peers as `WARN`), and add **Copy Mesh Markdown** / **Download (.md)** directly in the Partner Mesh Matrix.

![PortDesk v2.7.0 Spec Auditor (oaw-audit 2.5, C01–C16 including C16 Publisher Attestation & Cryptographic Integrity) with PASS Directed Partner Mesh Matrix showing HarborQuote as closed read-only provider and 1-click Copy Mesh Markdown](docs_dev/screenshot-auditor-c16-v27.png)

## What's new in v2.6.0

- **oaw-audit 2.4.0** adds C15, Network Integrity & Directed Partner Mesh Hygiene. It checks duplicate agent names, `front_man` binding, tool references, and partner URLs against Cognizant PRs #417, #419, and #421. PortDesk and HarborQuote pass all 15 checks.
- **Verify Partner Mesh** in the Spec Auditor and `--mesh` on the CLI probe up to eight declared HTTPS partner origins and report reachability, published peer policy, and return declarations. The drawer also adds **PortDesk vs SymbioMesh**.

## New in v2.5.0 · Wave 16 (`oaw-audit 2.3.0` C14 Multi-Hop Partner Audit + Stress Memo & Blind Approver Envelope)

- **`oaw-audit 2.3.0` Check `C14` (Delegated Partner Reachability & Consent Coverage):** Mirrors upstream `cognizant-ai-labs/agentic-web` PR #487 via cycle-guarded BFS from `front_man` across every specialist agent in `.network.json`, verifying that every direct OR multi-hop delegated partner carries a `link_labels` consent label and `allowed_peers` coverage and catching orphaned unreachable partner URLs (`14/14 checks`, `100/100 PASS, 0 WARN` on PortDesk & HarborQuote).
- **1-Click `Copy Stress Memo` (SlyGuard-Verified):** Inside Schedule D's FX & Freight Stress-Test Sandbox, exporters can copy a boardroom sensitivity memo verified through `ComplianceReview.leaks` + `SlyGuard` to guarantee `0` private `sly_data` fields leak.
- **Compliance Approver Blind Downside Stress Envelope (`+10% FX / +20% Freight`):** Inside the blind **Compliance Approver** role, approvers now see the worst-case public landed-cost and customs-settlement envelope while remaining 100% blind to private supplier cost, tax ID, and margin floor (`✓ Screen searched: 0 private values`).

![PortDesk v2.6.0 Spec Auditor (oaw-audit 2.4, C01–C15) with Verify Partner Mesh live Directed Partner Mesh Matrix and PortDesk vs SymbioMesh head-to-head compare](docs_dev/screenshot-partner-mesh-v26.png)

![PortDesk v2.5.0 Blind Compliance Approver (Form PD-R) showing the public Downside Stress Envelope (+10% FX / +20% Freight), EVFTA saving vs MFN, redacted exporter-private sly_data fields, and Screen searched: 0 private values](docs_dev/screenshot-approver-envelope-v25.png)

![PortDesk v2.5.0 Spec Auditor drawer running oaw-audit 2.3 across all 14 checks (C01–C14 including multi-hop delegated partner reachability) with 100/100 PASS, 0 warn, 0 fail](docs_dev/screenshot-auditor-c14-v25.png)

## New in v2.4.0 · Wave 15 (PR #481 Merged + FX/Freight Stress-Test + Downloadable Seal Drill JSON)

- **Official Cognizant Directory PR [#481](https://github.com/cognizant-ai-labs/agentic-web/pull/481) Merged (`f1d4af9`):** Both PortDesk (`github.io`) and HarborQuote (`pages.dev`) are approved and merged into the official Open Agentic Web site list.
- **FX & Freight Stress-Test Sandbox (`Schedule D`):** Non-mutating sensitivity sliders (`FX shock -15%…+15%`, `Freight surcharge 0%…+40%`) model real-time FOB/CIF/DDP landed-cost impact, CIF duty/VAT cascade, destination-currency customs settlement, and bilateral FTA cushion without mutating the filing or touching private `sly_data`.
- **Download Clean JSON inside the 1-Byte Seal Tamper Drill:** Export the signed ECDSA P-256 drill certificate JSON right from the tamper card, edit 1 byte in any text editor, and drop it into **Verify a certificate file** for independent Web Crypto verification.
- **Expanded `oaw-audit C01–C13` Head-to-Head Compare:** Added live comparison chips for **PortDesk vs LandedGate** and **PortDesk vs R7 Mesh** inside the Spec Auditor drawer.

## New in v2.3.0 · Open Agentic Web Challenge Wave 14

- In **Seal**, select **Simulate 1-Byte Seal Tamper**. On a draft, PortDesk signs an in-memory snapshot with a one-use key. On a sealed filing, it copies the existing certificate. The drill flips one UTF-8 byte in the signed payable total, then shows the exact byte offset and the failed SHA-256 commitment and ECDSA P-256 checks. **Restore Verified Seal** reruns both checks against the original. Both certificate copies are scanned for private `sly_data` fields.
- The published PortDesk and HarborQuote sites passed Cognizant Stage 1 and the scripted headless Chrome checks on December 30, 2026. [Official conformance transcripts](CONFORMANCE.md)

## New in v2.2.0

- **`oaw-audit 2.2.0` Check `C13` — Prompt-Injection & Hidden-Unicode Surface Audit.** Beyond MVP profile 0.3 conformance (`C01–C12`), `oaw-audit` now scans every public string in `agent-manifest.json`, `<network>.network.json`, `links.json`, and `agent-mcp.json` for invisible zero-width/bidi/tag Unicode characters, mixed-script Cyrillic/Greek homoglyph spoofing, instruction-override directives, and credential/`sly_data` exfiltration lures. Both PortDesk and HarborQuote pass **13/13 (100/100 PASS, 0 WARN)**.
- **Spec Auditor Head-to-Head Compare Mode.** PortDesk's in-browser Spec Auditor drawer adds one-click **Head-to-Head Compare (`C01–C13`)** (`PortDesk vs HarborQuote`, `PortDesk vs BeaconGrid`, `PortDesk vs Fieldcraft`), auditing both live origins in parallel and displaying a side-by-side 13-check compliance & security matrix.
- **LLM Tool-Contract Fuzz Suite & Judge Fast-Path.** Added `tests/llm-contract.test.mjs` verifying strict JSON Schemas and messy-argument resilience across all `website_*` actions (testing real-world model outputs like `qwen3.8-flash`), plus root [`JUDGE.md`](JUDGE.md).

## New in v2.1.0

- **Blind customs review.** The **Exporter Declarant** prepares Form PD-1 and selects
  **Submit for Approval**. The **Compliance Approver** sees the corridor, HS lines,
  duties, freight provenance and documents. The review withholds the exporter's tax ID,
  margin floor, wholesale unit costs and commitment nonce. This demo switches roles in
  one browser session. The signed public certificate is the shareable record.
- **Approve & Countersign Seal** signs the submitted version and adds a separate ECDSA
  P-256 signature over the decision and manifest digest. **Hold for Inspection** blocks
  direct sealing of a draft and requires a fresh submission for approval. A hold on an
  existing seal is signed immediately. The certificate and **Export Audit (.md)** carry
  the signed decision and any previous holds recorded with it.
- **Verify HarborQuote via BeaconGrid** opens a visitor consent card for both outside
  sites. Declining opens no frame and sends zero bytes. Approving sends the public
  `HarborQuote` directory query and requests registry state, HarborQuote's bridge catalog,
  and its public publisher attestation and signed files. PortDesk compares the listing
  with the approved address and verifies the attestation locally. On GitHub Pages,
  BeaconGrid shares PortDesk's web origin, so its bridge runs in an iframe with an
  opaque sandbox origin.
- **Test Injection Guard** simulates a poisoned HarborQuote reply. The inbound guard
  strips invisible Unicode, quarantines instruction-like text and validates the typed
  reply. The drill checks the filing before and after screening and checks what the
  outbound guard would send. Its result and available BeaconGrid measurements appear in
  **Export Audit (.md)**.
- **oaw-audit 2.1.0** ships with the CLI and the browser Spec Auditor. The 12 checks
  still target the Open Agentic Web MVP 0.3 profile.

The 1280 × 800 previews show the role switch and injection drill from development.

| Blind Compliance Approver | Test Injection Guard |
| --- | --- |
| ![Blind approver preview with public cargo, verification checks and four withheld fields](docs_dev/screenshot-approver.png) | ![Injection drill preview showing the simulated partner reply and zero changed filing fields or leaked private bytes](docs_dev/screenshot-injection.png) |

## New in v2.0

- **Consent before the wire, with no API key.** **Run Live 2-Origin Handshake** opens a
  visitor consent card. It names the partner's exact origin
  (`https://harborquote-peer.pages.dev` on the hosted site), lists the six shipment fields
  that will cross, adds the container type and HS codes the handshake also sends, and shows
  the four private `sly_data` fields that stay. Nothing is sent until you answer.
  - **Approve & Call HarborQuote** runs `quote_voyage` and `compare_incoterms` through the
    live action bridge, shows every `postMessage` message and offers **Attach Quote to
    Filing**.
  - **Decline — Send 0 Bytes** stops before HarborQuote's manifest is read, so no bridge
    frame or MessagePort is opened. The panel reads **CONSENT DECLINED · 0 bytes sent to
    `<origin>` · bridge not contacted**.

  The card follows the filing while it is open, and an approval covers only the values it
  shows. `tests/wire-consent.test.mjs` clicks the panel's own buttons and checks that
  declining makes zero `ActionBridgeClient` calls, requests or frames.
- **Test Leak Guard** runs locally before the handshake is approved. It can send the
  cleaned quote request after the visitor approves the same origin and public arguments.
- **oaw-audit 0.3.2 checks REST tools (C11).** The reference runtime sends
  `sly_data.backend_token` to every REST tool as a Bearer header, and no `allow` rule stops
  it. C11 now warns when a REST tool on another origin sits in a network that writes
  `sly_data` or can receive `backend_token`. PortDesk and HarborQuote have no REST tools.

![The visitor consent card in PortDesk's Cross-Origin Wire: the target origin https://harborquote-peer.pages.dev, the six public shipment fields plus equipment and hsCodes that will cross, the four private sly_data fields that stay, masked, and the buttons Approve & Call HarborQuote and Decline — Send 0 Bytes](docs_dev/screenshot-wire.png)

## New in v1.9

- **The seal signs what you confirmed.** The manifest, total and version are read before the
  first `await`, so nothing that happens while Web Crypto makes the key or signs can change
  them. Until the seal is committed, every change is refused with "Filing is currently
  being sealed."
- **Quote provenance.** An `HQ1` quote token ends in an unkeyed SHA-256 checksum.
  HarborQuote does not sign it, and anyone can recompute it. PortDesk therefore keeps a
  receipt for each quote token that HarborQuote's bridge returns during the page session,
  and labels a filing's quote **Bridge-Verified (`<origin>`)** or **Format & Digest Checked
  (external/manual token — not fetched via live bridge in this session)**. The freight
  card, the seal dialog, the signed manifest and the audit export carry the label.
  Because the checksum can be recomputed, every field must also be in HarborQuote's own
  format: whole cents with no sign or exponent, a non-zero main freight, equipment that
  matches the mode, and a real validity window of at most 31 days that does not start after
  today. A re-digested token with a negative freight is refused, so it can never reach a
  signed certificate or pass the margin guardrail.
- **Handshake → Attach Quote → Seal.** After **Run Live 2-Origin Handshake**, **Attach
  Quote to Filing** puts that quote on Form PD-1 in one click.
- **C11 reads every agent** (oaw-audit 0.3.1). A wildcard `sly_data` rule on any agent
  fails, and a specialist that sends named fields to a partner warns.
- **C04 and C05 name their reference.** They compare with the reference runtime and
  action-bridge page. MVP 0.3 allows other runtimes.
- **The replay says who ticks the documents.** That step is labelled **Demo operator
  sign-off (physical docs confirmed)**.

## New in v1.8

- **Audit any site from a link.** `https://keyrook-labs.github.io/portdesk/?audit=<address>`
  opens the Spec Auditor and runs the 12 checks on that address. It accepts `https://`, and
  `http://` only on `localhost`, `127.0.0.1` or `[::1]`. Anything else (`javascript:`,
  `data:`, `file:`, public `http://`) is refused and nothing is audited.
- **Compliance badge.** Every Spec Auditor result shows an SVG badge, `oaw-audit` beside
  `100/100 PASS` in customs emerald (amber for WARN, crimson for FAIL), with **Copy Audit
  Link**, **Copy Badge (.md)** and **Download Badge (.svg)**.
- **Badges from the CLI.** `--badge` prints the README snippet and `--badge-svg` prints the
  SVG. `--audit-url` gives a folder audit its public address, so the badge can link to it.
- **No badge service.** `site/badges/` holds one SVG for each of the 36 results the 12
  checks can give, served by GitHub Pages. A badge records a result and can be pasted
  anywhere, so trust the link: it audits the site again, live.
- **Live hosted peer in the wire capture.** The wire screenshot is taken from the `docs/`
  build against `https://harborquote-peer.pages.dev`.

```md
[![oaw-audit 100/100 PASS](https://keyrook-labs.github.io/portdesk/badges/oaw-audit-100-pass.svg)](https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/)
```

[![oaw-audit 100/100 PASS](https://keyrook-labs.github.io/portdesk/badges/oaw-audit-100-pass.svg)](https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/)

## New in v1.7

- **Leak guard.** `site/sly-guard.js` wraps the runtime's `ActionBridgeClient.request`, so
  every message PortDesk posts to HarborQuote's bridge (the Request quote button, the
  replay, the Cross-Origin Wire and the assistant's partner calls) is rebuilt first. Only
  `catalog` and `execute` messages leave, with each action's allowlisted arguments in their
  public formats, an empty `slyData` and no private key or value at any depth. An action
  without an allowlist is refused. The official `runtime/` files stay unmodified.
- **Test Leak Guard.** One button on Form PD-W attaches the filing's tax ID, margin floor,
  commitment nonce and unit costs to a real `quote_voyage` call. The verdict reads
  **BLOCKED BEFORE WIRE · 4 private fields stripped**, shows the attempted keys struck
  through beside the payload that was posted, and measures **0 private bytes crossed
  postMessage**. HarborQuote answers the clean call. Nothing is sent unless a dry run of
  the guard has already stripped every private value.
- **Export Audit (.md).** From the stamp, the Seal card or a verified certificate, one
  click saves `<filing-id>-clearance-audit.md`: export corridor and HS lines, FTA saving
  vs MFN, destination currency with the ECB rate badge, the HarborQuote voyage quote and
  Incoterm split, a `sly_data` privacy proof, the SHA-256 manifest digest and the ECDSA
  P-256 seal key and publisher fingerprints. It is built from the verified certificate, so
  wholesale costs and the margin floor are never a source. If a private value would still
  appear (in the declarant's name, say), nothing is written. Text from a certificate is
  neutralized, so it cannot turn into Markdown, HTML or a link.
- **Simulate Tamper on the stamp.** The +$1 test now has a button under the crimson seal
  as well as in the Seal card.

## New in v1.6

- **Cross-Origin Wire.** **Run Live 2-Origin Handshake** calls HarborQuote's action bridge
  from PortDesk's origin with no LLM key: `quote_voyage` (voyage dates, container fill,
  quote token) and `compare_incoterms` (who pays the freight under FOB, CIF and DDP). The
  panel shows both origins, each call's round-trip time and status, and the messages sent
  and returned over `postMessage`.
- **`sly_data` privacy boundary audit.** Below the messages, a green column lists what
  crossed the wire (HS codes, container size, route corridor, gross weight, mode, cargo
  class, volume), read back from the sent messages. An amber column lists what stayed:
  `marginFloorUsd`, `exporterTaxId`, `commitmentNonce` and wholesale unit costs. The audit
  searches every message sent on the bridge port for those field names and values and
  reports the matches.
- **Seal tamper test.** After you seal a filing, or load a `.portdesk-seal.json`,
  **Simulate Tamper (+1 USD)** adds $1 to the freight total in a copy and runs the same
  SHA-256 and ECDSA checks as the verifier. **Seal Intact** becomes **Tampered Payload
  Rejected**, with both digests and the differing characters marked. **Restore Valid
  Seal** verifies the original again.

## The two desks

| PortDesk local preview | HarborQuote (`http://localhost:8081/`) |
| --- | --- |
| ![PortDesk with the publisher attestation, persona switch, Cross-Origin Wire, four export lanes and the clearance journey](docs_dev/screenshot-hero.png) | ![HarborQuote with the publisher-attested pill, voyage schedule strip, clickable ocean lanes and live quote card](docs_dev/screenshot-harborquote.png) |

After sealing, by hand or with the recorded replay, HarborQuote's quote is attached, the
filing is signed with ECDSA P-256, and the seal is stamped on Form PD-1. **Verify
signature** recomputes the manifest's SHA-256 digest and runs `crypto.subtle.verify` with
the certificate's public key. **Try a tampered copy** cuts the exporter-pays total by
20%, recomputes the digest so it matches, and shows that the signature still rejects it.
**Simulate Tamper (+1 USD)** raises the sealed freight total by $1 in a copy, which the
SHA-256 check rejects. **Export Audit (.md)** saves the clearance and privacy report.
**Download certificate (.json)** saves `PD-….portdesk-seal.json`: the signed public
manifest, its SHA-256 digest, the ECDSA P-256 signature and the public key as JWK and
SPKI, with no tax ID, wholesale cost or margin floor. **Print Form PD-1** prints the
sealed form on A4 without the controls. The Seal card's **Verify a certificate (.json)**
checks any such file in the browser, before or after sealing, and names the failure:
digest tampered, signature invalid, key swapped or missing fields.

![Sealed PortDesk filing: the freight quote marked Bridge-Verified with HarborQuote's origin, the crimson customs seal on Form PD-1, signature verified, Simulate Tamper (+1 USD) pressed with the tampered payload rejected, and the certificate download, print and Export Audit (.md) actions with the saved-audit note](docs_dev/screenshot-sealed.png)

## Architecture

![Architecture: PortDesk, consent card, action bridge, HarborQuote, sly_data boundary and oaw-audit](docs_dev/ARCHITECTURE.svg)

1. The visitor asks PortDesk's front agent, `portdesk_desk`, for a freight quote.
2. PortDesk's agent calls the partner network `http://localhost:8081/harborquote`. The
   runtime first shows a **consent card** with the partner's name, its link and the first
   140 characters of the request. Nothing leaves PortDesk until the visitor allows it.
3. The call goes through HarborQuote's **action bridge** (`peer/bridge/action-bridge.html`),
   an iframe on HarborQuote's origin that answers `postMessage` requests only for actions
   shared with the caller's origin (`callerOrigins`). HarborQuote shares only reads:
   `get_carrier_lanes`, `quote_freight_shipment`, `check_port_congestion`, `quote_voyage`
   and `compare_incoterms`.
4. HarborQuote returns a quote with a `quoteToken`: lane, cargo, charges, validity and an
   unkeyed SHA-256 checksum. PortDesk checks the token against its own manifest before it
   accepts it. The checksum catches a changed or mistyped token but is not an issuer
   signature, so PortDesk also records the HarborQuote origin that sent the token in this
   session. The exporter's ECDSA P-256 seal then covers the token and that record.
5. To seal, `customs_sealing_officer` previews the filing and calls
   `website_seal_customs_filing` with the expected version and total payable. The page
   asks the visitor to confirm in a dialog before it signs.

### The `sly_data` privacy boundary

The exporter's tax ID, wholesale unit costs and margin floor live in PortDesk's
**What leaves your browser** card. Its left column lists the exact fields a quote request
sends to HarborQuote (origin and destination port, mode, cargo class, gross kg, m³); its
right column lists what stays in the browser and the local margin check (`Margin healthy`
or `Below floor`). The private margin check returns its figures only in `sly_data`
(`private_margin_check`, `private_seal_ledger`). The runtime shows them to the visitor in a
"Private to you" note and never puts them in a model prompt. The network allows them only
`to_upstream`, with no `to_downstream` rule, so they never reach HarborQuote. oaw-audit
check C11 reads every agent in a network: a wildcard downstream rule fails, and named
fields that reach a partner warn. It also warns about a REST tool on another origin that
could receive `sly_data.backend_token`, which no `allow` rule covers.

The Cross-Origin Wire sends HarborQuote two more public facts than a quote request, the
container type and the HS codes, and audits what it sent. Whatever builds a call, the
private fields are also removed at the last step before `postMessage` by
`site/sly-guard.js`, which **Test Leak Guard** demonstrates.

## Publisher attestation

Each site publishes `attestation.json` in the `agentify-dom/attestation/v1` format: the
publisher's public key (JWK), the SHA-256 of its agent files (manifest, network and HOCON
source, discovery files, site actions, the bridge and every module the bridge runs), the
addresses it is served from, and an ECDSA P-256 signature over the canonical JSON.

- The header pill turns emerald, **Publisher attested · ECDSA P-256**, only after your
  browser has checked the signature, the key fingerprint, the origin and every file. A
  changed file or forged field shows **Attestation failed**.
- [BeaconGrid](https://keyrook-labs.github.io/beacongrid/) reads the same file from
  another origin, checks it and scores both hosted builds **100/100 Attested**.
- `npm run sign` signs `site/` and `peer/`; `npm run build:networks` and
  `npm run build:pages` sign as well. An unchanged set of files keeps its signature.
- The private keys are in `.keys/` (git-ignored, never published). Keep that folder to
  keep the same publisher identity: without it, the next signature uses a new key.

### Repository layout

| Path | What it is |
| --- | --- |
| `site/` | PortDesk: page, actions, customs engine, seal and tamper test, Cross-Origin Wire and its consent card (`wire.js`, `wire-panel.js`), leak guard (`sly-guard.js`), audit export (`clearance-audit.js`), network (`portdesk.hocon`), bridge |
| `peer/` | HarborQuote: page, freight engine, quote actions, network (`harborquote.hocon`), bridge |
| `site/runtime/`, `peer/runtime/` | Official browser runtime from the agentify-website skill, unmodified (C04 checks it) |
| `tools/oaw-audit/` | The auditor (`auditor.mjs`), the badge and permalink module (`badge.mjs`) and the CLI |
| `site/badges/` | The 36 badge images README snippets point to (written by `npm run build:networks`) |
| `vendor/agentify-website/` | Official skill scripts: `build_network.mjs`, `serve_site.mjs`, templates |
| `scripts/` | `serve.mjs`, `build-networks.mjs`, `build-pages.mjs`, `sign-attestations.mjs`, `verify-all.mjs` |
| `site/attestation.js`, `peer/attestation.js` | The pill's in-browser check (identical files) |
| `tests/` | 162 `node --test` tests, including approval, injection screening and BeaconGrid consent |
| `docs/` | GitHub Pages build output (`npm run build:pages`) |
| `docs_dev/` | Screenshots, architecture diagram, demo script, Devpost text |

## Run it locally

Requires Node.js 22 or later. There are no npm dependencies to install.

```sh
node scripts/serve.mjs      # or: npm run serve
```

- PortDesk: <http://127.0.0.1:8080/> (also reachable as <http://localhost:8080/>)
- HarborQuote: <http://localhost:8081/>

The two sites use different ports and host names, so each runtime's key storage stays on
its own origin. Stop the servers with Ctrl+C.

No API key? Select **Run the recorded replay** on PortDesk. It plays back a recorded
assistant session, with no model, against the page's real actions and HarborQuote's real
bridge. You still answer the consent card and the seal dialog yourself, and a labelled demo
operator sign-off ticks the documents. **Run Live 2-Origin Handshake** checks the two
origins without a key, after you approve its consent card. Live Neuro SAN agent delegation,
with its consent card, runs in **Ask PortDesk** on your own key.

## Bring your own key (BYOK)

The assistant calls the LLM provider straight from the browser. Open **AI model settings**
under the chat on either site:

| Provider | How to connect |
| --- | --- |
| Mozilla Otari | Select **Connect with Otari (US)** or **Connect with Otari (EU)**, sign in at otari.ai and approve a key for this site. You set its spending limit and expiry. The default router is `https://api.otari.ai/api/v1`. |
| OpenRouter | Select **Connect with OpenRouter**, sign in and approve a key. It uses a free model with a daily limit. |
| OpenAI | Paste an OpenAI API key into **API key** and select **Save and start**. |
| Anthropic | Paste an Anthropic API key into **API key** and select **Save and start**. |

**Advanced settings** let you set another router URL or model. The key is kept in this
browser only (the tab's `sessionStorage`, and a saved profile in `localStorage` if you
save one). It never goes in a URL, and the sites have no server to send it to.

What the provider receives: your messages and the page's public filing data. It never
receives `sly_data`.

## oaw-audit

```sh
node tools/oaw-audit/cli.mjs <site folder | site URL | network URL> [--json | --markdown | --badge | --badge-svg] [--audit-url URL] [--out FILE] [--strict] [--no-exec]
```

Examples:

```sh
node tools/oaw-audit/cli.mjs site                                  # a local folder
node tools/oaw-audit/cli.mjs peer --strict                         # exit 1 on any WARN
node tools/oaw-audit/cli.mjs http://localhost:8081/ --markdown --out audit.md
node tools/oaw-audit/cli.mjs https://example.org/ --json           # any CORS-enabled site
node tools/oaw-audit/cli.mjs https://example.org/ --badge          # README badge, linked to a re-audit
node tools/oaw-audit/cli.mjs site --badge --audit-url https://example.org/   # the same for a folder
node tools/oaw-audit/cli.mjs site --badge-svg --out badge.svg      # the SVG badge itself
node tools/oaw-audit/cli.mjs --mesh https://example.org/ --md      # directed partner matrix
npm run audit                                                      # site/ and peer/
```

For a folder, the CLI imports `bridge/bridge-actions.js` in Node to read the registered
action definitions, so it runs that site's code. Audit only folders you trust, or pass
`--no-exec` for static analysis. URLs are always analysed statically. The CLI exits 1 on
FAIL, and also on WARN with `--strict`; a badge is still written then, in crimson or amber.

### MVP profile 0.3 conformance

oaw-audit validates against the Open Agentic Web reference runtime and action-bridge
profile, as the agentify-website skill builds it. C04 and C05 compare `runtime/` and the
bridge page with those references. MVP 0.3 itself allows other runtimes, so a site that
fails only C04 or C05 may still conform to the specification.

Both sites pass all 15 checks with a score of 100/100, 0 WARN and 0 FAIL.

| Check | What it verifies | PortDesk | HarborQuote |
| --- | --- | --- | --- |
| C01 | `agent-manifest.json` structure | PASS | PASS |
| C02 | Resolved `.network.json` matches the HOCON | PASS | PASS |
| C03 | `.well-known` discovery and `agent-mcp.json` parity | PASS | PASS |
| C04 | `runtime/` matches the reference runtime | PASS | PASS |
| C05 | Reference action-bridge profile | PASS | PASS |
| C06 | `callerOrigins` scope on shared actions | PASS | PASS |
| C07 | Irreversible action pre-check and version/amount guard | PASS | PASS |
| C08 | Anti-patterns: demo mode, placeholders, hardcoded secrets and private keys (PEM or JWK) | PASS | PASS |
| C09 | Partner links and consent-card labels | PASS | PASS |
| C10 | Grounding rules and sample-query parity | PASS | PASS |
| C11 | `sly_data` privacy boundary: every agent and REST tool | PASS | PASS |
| C12 | Hosting headers (CORS, worker CSP, framing) | PASS | PASS |
| C13 | Prompt-injection and hidden-Unicode surface scan | PASS | PASS |
| C14 | Delegated partner reachability and consent coverage | PASS | PASS |
| C15 | Network integrity and directed partner mesh hygiene | PASS | PASS |
| | **Total** | **15/15** | **15/15** |

On the local build, C09 adds a note that `http://localhost:8081/harborquote` works only on
this machine. `npm run build:pages` replaces it with the hosted https URL.

## Verify

```sh
npm run verify        # official builder --check, four strict audits, and all tests
npm test              # tests only, including every attestation's digests and signature
npm audit --omit=dev  # audit production dependencies with the checked-in lockfile
npm run sign          # re-sign site/ and peer/ after editing an attested file
npm run build:pages   # rebuild docs/ for GitHub Pages
npm run build:pages -- --portdesk-only  # rebuild PortDesk and retain the bundled peer
```

Set `OFFICIAL_SKILL_DIR=<agentic-web>/skills/agentify-website` to also compare the vendored
skill files byte for byte against a fresh checkout.

## Deploy

```sh
PAGES_BASE=https://<user>.github.io/<repo>/ npm run build:pages
```

The build writes `docs/` (PortDesk), `docs/peer/` (HarborQuote) and `docs/.nojekyll`,
points PortDesk at the hosted HarborQuote, rebuilds both networks with the official
builder, signs both attestations and audits both folders. Publish with GitHub Pages
("Deploy from a branch", folder `/docs`). To host HarborQuote on another origin, set
`HARBORQUOTE_URL=https://<host>/harborquote`. `_headers` covers Netlify and Cloudflare
Pages.

The live demo is built with:

```sh
PAGES_BASE=https://keyrook-labs.github.io/portdesk/ \
HARBORQUOTE_URL=https://harborquote-peer.pages.dev/harborquote npm run build:pages
```

Then deploy `docs/peer/` to the `harborquote-peer` Cloudflare Pages project as well, so
its attestation matches its files. `docs/peer/404.html` stops Cloudflare Pages from
answering a missing file with the home page.

## Disclaimer

Lotus Bay Trading Co., Ltd. and the carriers are fictional. Tariff rates
(dataset PD-TARIFF-2025.4) and freight rates (sheet HQ-TS-2025-W49) are indicative. The
seal is the exporter's own pre-clearance certificate, not a customs authority decision.

## License

MIT, see [LICENSE](LICENSE). The runtime and vendored skill files are Apache 2.0.
