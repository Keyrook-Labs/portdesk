# Demo script: PortDesk & HarborQuote v2.0 (1:55)

Target length 1:55, hard limit 2:00. About 200 spoken words at a calm pace (about 130 words
a minute). Record at 1280×800, browser zoom 100%, no notifications. No API key is needed.

## Where each path runs

| Path | API key | What runs | What the visitor approves |
| --- | --- | --- | --- |
| **Cross-Origin Wire** (top of the page) | none | Live calls from PortDesk's origin to HarborQuote's action bridge, with no model | Consent card: **Approve & Call HarborQuote**, or **Decline — Send 0 Bytes**. **Test Leak Guard** runs without a card |
| **Recorded replay** | none | Recorded tool calls with no model, on the real page actions and bridge | Consent card and seal dialog. A labelled demo operator sign-off ticks the documents |
| **Ask PortDesk** (bottom of the page) | the visitor's own (BYOK) | Live Neuro SAN agent delegation: `portdesk_desk` hands sealing to `customs_sealing_officer` and freight to HarborQuote's network | Consent card before HarborQuote, dialog before the seal |

The video takes the zero-key path. To show the agents delegating, see
[With an API key](#with-an-api-key).

**Before recording**

1. Commit and push, so GitHub Pages serves v2.0. Until then the hosted site has no consent
   card. HarborQuote is unchanged in v2.0 and needs no redeploy.
2. Open `https://keyrook-labs.github.io/portdesk/` in a fresh window.
3. Put this link on the clipboard for the Spec Auditor step:
   `https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/`
4. In a terminal in the repo folder, type the command for the last step without running it:
   `node tools/oaw-audit/cli.mjs https://harborquote-peer.pages.dev/ --badge`

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:08 | PortDesk header; hover the **Publisher attested** pill | "PortDesk is an export clearance desk with no backend. My browser just verified the publisher's signature." |
| 0:08–0:15 | Form PD-1: click **Cat Lai → Rotterdam**; scroll to **Duties & landed cost**, point at **Certificate saving** ($21,453.60) | "Seafood to Rotterdam. The EU–Vietnam trade agreement saves over twenty-one thousand dollars in duty." |
| 0:15–0:27 | **Run Live 2-Origin Handshake**; on the consent card, point at the target origin, the green column, then the amber one | "Before calling the freight site, PortDesk asks me. This exact origin, these shipment facts, and never my tax ID, margin or costs." |
| 0:27–0:34 | **Decline — Send 0 Bytes**; point at the banner | "I decline. Zero bytes are sent. The bridge is never contacted." |
| 0:34–0:46 | **Run Live 2-Origin Handshake** again, **Approve & Call HarborQuote**; point at both origins, both calls, then the `sly_data` audit | "Now I approve. Two live calls cross to HarborQuote's origin, and the audit finds zero private fields." |
| 0:46–0:52 | **Attach Quote to Filing**, point at **Bridge-Verified** | "One click attaches the quote, verified as sent by HarborQuote's bridge." |
| 0:52–1:02 | **Test Leak Guard**; the crimson stamp and the struck-through keys | "Now I attack it, stuffing private values into a real call. All four are stripped before the wire." |
| 1:02–1:20 | **Next: Compliance Docs** in the quote banner; tick the five documents, type the name, **Seal filing**, point at **Quote provenance**, **Sign and seal the filing** | "Only a person can tick the documents. Sealing can't be undone, so a dialog shows the total and the quote's origin before Web Crypto signs." |
| 1:20–1:30 | **Simulate Tamper (+1 USD)** under the stamp, then **Restore Valid Seal** | "Add one dollar to a copy. The SHA-256 no longer matches, so it's rejected." |
| 1:30–1:35 | **Export Audit (.md)**; the note "0 private fields inside" | "One click saves the privacy audit." |
| 1:35–1:47 | New tab, paste the `?audit=` link; the Spec Auditor opens at 100 PASS with its badge; **Copy Badge (.md)** | "Any Open Agentic site can be audited from a link. HarborQuote scores one hundred on all twelve checks." |
| 1:47–1:55 | Terminal: run the `--badge` command | "oaw-audit also flags REST tools that could receive a private token. It's MIT, with no dependencies." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL> --badge` · MIT

## With an API key

To show the live agents, connect a key in AI model settings (Otari or OpenRouter) before
recording. In the 0:46 step, skip **Attach Quote to Filing**. In **Ask PortDesk**, send
"Get an ocean freight quote from HarborQuote for this shipment and attach it." and select
**Allow** on the consent card. The agent's call crosses the same action bridge, so the
freight card reads **Bridge-Verified**. In the 1:02 step, tick the documents, then send
"Preview the filing and seal it. The declarant is Nguyen Thi Lan." `portdesk_desk`
delegates to `customs_sealing_officer`, and the same seal dialog opens.

## Timing check

Rehearse once with a stopwatch. The handshake and the hosted audit wait on the network, so
start speaking as you click. If you pass 1:58, drop the **Export Audit (.md)** step. If
there is time to spare, press **Request quote** to show the page's own consent card and
choose **Don't contact HarborQuote Freight Desk**, or open BeaconGrid's probe of PortDesk
(`https://keyrook-labs.github.io/beacongrid/?probe=https://keyrook-labs.github.io/portdesk/`)
to show its 100/100 **Attested** score from another origin.
