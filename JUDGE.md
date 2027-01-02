# PortDesk v2.9.0 & HarborQuote — 30-Second Judge Fast-Path

**Live Two-Origin HTTPS Demo (0 API key required for every proof below):**
- **PortDesk (`github.io`):** https://keyrook-labs.github.io/portdesk/
- **HarborQuote Peer (`pages.dev`):** https://harborquote-peer.pages.dev/
- **Official Cognizant Directory:** Merged in [`cognizant-ai-labs/agentic-web` PR #481](https://github.com/cognizant-ai-labs/agentic-web/pull/481) (`f1d4af9`).

| Step | Action | What You Verify |
| --- | --- | --- |
| **1** | Check the header pill | **`Publisher attested · ECDSA P-256`** — browser locally verified SHA-256 digests of every agent and bridge file against `attestation.json`. |
| **2** | Click **Run Live 2-Origin Handshake** → **Decline — Send 0 Bytes** | Consent gate stops before loading HarborQuote's manifest: **`CONSENT DECLINED · 0 bytes sent`**. Click again → **Approve & Call HarborQuote** to watch live cross-origin `postMessage` calls to `harborquote-peer.pages.dev`. |
| **3** | Click **Test Leak Guard** | Attempts to smuggle `exporterTaxId`, `marginFloorUsd`, `commitmentNonce`, and `unitCosts` into `quote_voyage`: **`BLOCKED BEFORE WIRE · 4 private fields stripped · 0 private bytes crossed postMessage`**. |
| **4** | Switch **Desk role** to **Compliance Approver** | Blind customs review renders strictly from public filing facts (`✓ Screen searched: 0 private values`), including a public **Downside Stress Envelope (+10% FX / +20% Freight)** and independent **Approve & Countersign Seal** / **Hold for Inspection** controls. |
| **5** | Switch back to **Exporter Declarant** → adjust **FX & freight stress-test** → click **Copy Stress Memo** | Models live CIF duty/VAT cascade & destination-currency settlement, then runs `SlyGuard` before copying a clean boardroom memo (**0 private `sly_data` fields**). Click **Test Injection Guard** to see poisoned peer directives neutralized (`0 filing fields mutated`). |
| **6** | Click **Verify HarborQuote via BeaconGrid (3rd Origin)** → **Approve** | Live 3-origin verification (`PortDesk` → `BeaconGrid` → `HarborQuote`) with dual-origin consent and ECDSA P-256 verification. |
| **7** | Open **Spec Auditor** → **PortDesk vs HarborQuote** → **Download SARIF** | **`oaw-audit 2.7.0`** compares all **17 checks (`C01–C17`)**, including live **C03 A2A (`.well-known/agent-card.json`) & NANDA (`.well-known/agentfacts.json`) interop verification** (with broken `manifest.nanda` 404 detection), **C15 Network Integrity**, **C16 Publisher Attestation & Cryptographic Integrity** (ECDSA P-256 + SHA-256 digests + origin binding covering 18/16 files), and **C17 BYOK Client-Direct Key Hygiene**, with 1-click **Download SARIF (.sarif.json)**. **More rivals** adds live **vs EuroDuty (#534)** & **vs PolicyGuard (#540)** presets. |
| **8** | Click **Verify Partner Mesh** → **Export SVG** / **Copy Mesh Markdown** | Renders the live inline **Partner Mesh Topology SVG** (`100/100 PASS`) with HarborQuote classified as a closed least-privilege **`provider`** (`peer_policy: closed`, `allowed_peers: []`, action bridge declared), with 1-click **Copy Mesh Markdown**, **Download (.md)**, and **Export SVG**. |

In the **v2.3.0 build**, open **Seal** and click **Simulate 1-Byte Seal Tamper**. The card shows the original and changed byte, both failed Web Crypto checks and the privacy scan. **Restore Verified Seal** verifies the original. The drill runs from a draft in one click.

Both published sites passed the December 30, 2026 Stage 1 and headless Chrome scripted checks. [Official conformance transcripts](CONFORMANCE.md)

**Live BYOK Neuro SAN Chat:** Open **AI model settings** under **Ask PortDesk**, connect Mozilla Otari, OpenRouter, OpenAI, or Anthropic, and ask *"Quote ocean freight to Rotterdam and preview the clearance filing."*
