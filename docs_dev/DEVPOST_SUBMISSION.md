# Devpost submission (paste-ready)

**Project name:** PortDesk & HarborQuote
**Tagline:** Two linked, publisher-attested Open Agentic Websites for export clearance and freight, with consent between sites, a sly_data privacy boundary and oaw-audit to prove it.
**Repository:** https://github.com/Keyrook-Labs/portdesk (MIT)
**Live demo (two separate HTTPS origins):** https://keyrook-labs.github.io/portdesk/ (PortDesk on GitHub Pages) ↔ https://harborquote-peer.pages.dev/ (HarborQuote on Cloudflare Pages)
**Video:** YouTube link, under 2 minutes, recorded from `docs_dev/DEMO_SCRIPT.md`

Built by **Keyrook Labs** for the Open Agentic Web Challenge.

---

## Inspiration

An exporter at Cat Lai port juggles a customs broker, a freight forwarder and a
spreadsheet of private costs. Each party should see only what it needs. Agentic websites
could do this work, but only if one site's agent can ask another site for help without
leaking the exporter's data, and only if someone can check that it really works that way.

## What it does

- **PortDesk** is an export clearance desk. It classifies cargo by HS code, estimates
  duties, fees and import VAT for five destinations under FOB, CIF or DDP, builds the
  documents checklist and seals a pre-clearance filing with an ECDSA P-256 signature over
  a SHA-256 manifest digest. The sealed filing downloads as a `.portdesk-seal.json`
  certificate (no private ledger values) and prints as Form PD-1 on A4. Anyone can check
  such a file in PortDesk's Seal card, which re-hashes the manifest and runs
  `crypto.subtle.verify` locally.
- **A four-step clearance journey** (Cargo & HS → Freight Quote → Compliance Docs →
  Cryptographic Seal) and a **container load gauge** for payload and cube, with a split
  alert when the cargo needs a second box.
- **Live ECB exchange rates.** Duties and landed cost also show in EUR, JPY, GBP or SGD at
  the European Central Bank's latest reference rate, with a labelled offline fallback.
- **Four Vietnamese export lanes in one click:** seafood to Rotterdam (EVFTA, €), tuna and
  squid to Tokyo (CPTPP, ¥), prawns to Felixstowe (UKVFTA, £, two reefers) and a
  thin-margin stress test to Los Angeles that turns the private margin check amber.
- **HarborQuote** is a maritime freight desk: ocean lanes, an air rate card and port
  congestion, each quote drawn as a voyage schedule, with five read-only actions shared
  with any site through its action bridge.
- **Publisher attestation.** Both sites sign their agent files (ECDSA P-256 over SHA-256
  digests). A header pill verifies it in the visitor's browser, and BeaconGrid's prober
  scores both hosted sites 100/100 Attested.
- **Site to site.** PortDesk's agent asks HarborQuote's network for a quote. The visitor
  sees a consent card first. HarborQuote's answer carries a quote token that PortDesk
  re-checks before attaching it.
- **Privacy.** The exporter's tax ID, wholesale costs and margin floor stay in `sly_data`.
  The visitor sees the private margin check. No model and no partner site does.
- **Cross-Origin Wire.** One button, no LLM key: PortDesk calls `quote_voyage` and
  `compare_incoterms` through HarborQuote's bridge and shows both origins, round-trip
  times, status and the messages sent and returned over `postMessage`. A `sly_data` audit
  sets what crossed (HS codes, container size, route corridor, gross weight, mode, cargo
  class, volume) beside what stayed (margin floor, tax ID, commitment nonce, wholesale
  costs) and searches every message sent on the bridge port for the private names and
  values.
- **Seal tamper test.** **Simulate Tamper (+1 USD)**, under the crimson stamp and in the
  Seal card, adds $1 to the freight total in a copy of the certificate. The SHA-256 check
  rejects it and marks the differing digest characters. **Restore Valid Seal** verifies the
  original again.
- **Leak guard you can attack.** Every message to HarborQuote's bridge is rebuilt from a
  per-action allowlist just before `postMessage`. **Test Leak Guard** stuffs the tax ID,
  margin floor, commitment nonce and wholesale unit costs into a real `quote_voyage` call:
  **BLOCKED BEFORE WIRE · 4 private fields stripped**, the blocked keys struck through
  beside the posted payload, **0 private bytes crossed postMessage**, and HarborQuote still
  answers the clean call.
- **One-click clearance and privacy audit.** **Export Audit (.md)** writes
  `<filing-id>-clearance-audit.md` from the verified certificate: corridor, HS lines, FTA
  saving vs MFN, destination currency with the ECB rate badge, the HarborQuote voyage and
  Incoterm quote, a `sly_data` privacy proof (0 leaked fields), the SHA-256 manifest
  digest and the ECDSA P-256 fingerprints. It holds no tax ID, margin floor, nonce or
  wholesale cost, and text from a certificate cannot turn into Markdown or HTML.
- **oaw-audit.** A 12-check auditor for the Open Agentic Website MVP profile 0.3, as a CLI
  and as a Spec Auditor drawer in PortDesk, with one-click chips that audit live sites on
  `pages.dev` and `github.io`. Both sites pass 12/12.
- **Shareable audits and compliance badges.** `?audit=<address>` opens PortDesk's Spec
  Auditor and runs the 12 checks on that site from a single link (`https://`, or `http://`
  on this machine; `javascript:`, `data:` and other addresses are refused). Each result has
  an SVG badge (emerald PASS, amber WARN, crimson FAIL) with one-click **Copy Audit Link**,
  **Copy Badge (.md)** and **Download Badge (.svg)**. `oaw-audit --badge` prints the same
  README snippet, and its link audits the site again, live.
- **Recorded replay.** Judges without an API key can play back a recorded session against
  the real page actions and the real HarborQuote bridge.

## How we built it

Both sites are static HTML, CSS and JavaScript with no backend. Each assistant is a Neuro
SAN agent network (`portdesk.hocon`, `harborquote.hocon`) built with the official
agentify-website skill's `build_network.mjs` and run in the browser by the official,
unmodified runtime. The visitor brings a Mozilla Otari, OpenRouter, OpenAI or Anthropic
key, which stays in the browser.

PortDesk's front agent `portdesk_desk` uses page actions (`website_get_export_state`,
`website_classify_and_calculate_duties`, `website_add_or_update_cargo`,
`website_preview_clearance_filing`), a `customs_sealing_officer` sub-agent for the seal,
and HarborQuote's network URL as a partner tool. The seal action requires the expected
version and total payable, and the page asks the visitor to confirm.

![Architecture](docs_dev/ARCHITECTURE.svg)

Each site's `attestation.json` (`agentify-dom/attestation/v1`) lists the SHA-256 of the
manifest, network, discovery files, site actions, the bridge and every module the bridge
runs, signed with a publisher key that never leaves the build machine. `npm run verify`
runs the official builder check (0 errors, 0 warnings), oaw-audit `--strict` on both sites
and their Pages builds, and 121 tests, including every attestation's digests and signature.

The Cross-Origin Wire uses the runtime's own `ActionBridgeClient` and records what passes
through its `MessagePort`, so the panel shows the messages the bridge actually got. The
leak guard wraps that client's `request` method, so it covers the page's buttons, the
replay and the assistant's partner calls while the official runtime files stay unmodified.
Its tests run the same guard against HarborQuote's real bridge actions.

## Challenges

- Keeping private figures useful to the visitor while keeping them out of every prompt and
  every partner call. The margin check returns them only in `sly_data`, and the network
  allows `sly_data` upstream only.
- Two origins on one machine. `serve.mjs` serves PortDesk on `127.0.0.1:8080` and
  HarborQuote on `localhost:8081`, so key storage and the bridge's origin checks behave as
  they would on two real hosts.
- Trusting a partner's numbers. A quote token binds lane, cargo, charges and validity to a
  digest, so the agent cannot change a quote on its way into the filing.

## Accomplishments

- Two sites that call each other with consent, through a bridge that shares reads only.
- A privacy claim a judge can check in one click: every message to the partner, on screen.
- A leak attempt a judge can run in one click, blocked before anything is posted.
- Publisher attestation on both sites, checked in the browser and by BeaconGrid from
  another origin.
- An irreversible seal guarded by version, amount and a human confirmation.
- A conformance tool other teams can run on their own sites today, from the command line or
  from one link, and show with a badge in their README.

## What we learned

Conformance is easier to keep than to claim. Turning profile rules such as callerOrigins
scope, consent labels and the sly_data boundary into checks that fail `npm run verify`
made them part of every change instead of a final review.

## What's next

- Publish oaw-audit as a standalone npm package and a GitHub Action.
- Add more partner sites (insurance, inspection) to PortDesk's allowed peers.
- Real tariff data feeds in place of the indicative dataset.

## Built with

JavaScript, HTML, CSS, Node.js, Neuro SAN, HOCON, Open Agentic Web runtime,
agentify-website skill, Web Crypto (ECDSA P-256, SHA-256), Mozilla Otari, OpenRouter,
OpenAI, Anthropic, GitHub Pages.

---

## Optional: Community Tool

### #29987 URL to any additional tools or services you built while creating your Project

`https://github.com/Keyrook-Labs/portdesk/tree/main/tools/oaw-audit`

### #29988 Description of any additional tools or services you built while creating your Project

**oaw-audit — Open Agentic Web MVP Profile 0.3 Conformance & Privacy-Boundary Auditor (MIT, zero dependencies)**

oaw-audit checks any Open Agentic Website (local folder or live CORS-enabled URL) against MVP profile 0.3 and reports PASS, WARN or FAIL with a score out of 100. Its 12 checks cover the agent manifest (C01), the resolved network file (C02), `.well-known` discovery and `agent-mcp.json` parity (C03), an unmodified official runtime (C04), action bridge integrity (C05), callerOrigins scope on shared actions (C06), guards on irreversible actions (C07), demo modes, placeholders, hardcoded secrets and private keys, PEM or JWK (C08), partner links and consent labels (C09), grounding rules and sample-query parity (C10), the sly_data privacy boundary (C11) and hosting headers (C12).

CLI usage (Node.js 22+, zero dependencies):
```sh
node tools/oaw-audit/cli.mjs ./my-site --strict
node tools/oaw-audit/cli.mjs https://example.org/ --markdown --out audit.md
node tools/oaw-audit/cli.mjs https://example.org/ --badge      # README badge linked to a live re-audit
node tools/oaw-audit/cli.mjs ./my-site --badge-svg --out badge.svg
```
Pass `--no-exec` for static analysis of an untrusted folder. The exact same auditor is also embedded in PortDesk's **Spec Auditor** drawer so anyone can audit any public Open Agentic Website directly in the browser, share the result as a `?audit=` link (`https://keyrook-labs.github.io/portdesk/?audit=https://example.org/`) and copy or download its compliance badge.
