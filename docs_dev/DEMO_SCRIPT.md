# Demo script: PortDesk & HarborQuote v1.9 (1:55)

Target length 1:55, hard limit 2:00. About 200 spoken words at a calm pace (about 130 words
a minute). Record at 1280×800, browser zoom 100%, no notifications. No API key is needed.

## Where each path runs

| Path | API key | What runs | What the visitor approves |
| --- | --- | --- | --- |
| **Cross-Origin Wire** (top of the page) | none | Live calls from PortDesk's origin to HarborQuote's action bridge, with no model | The button press. The panel lists what it sends |
| **Recorded replay** | none | Recorded tool calls with no model, on the real page actions and bridge | Consent card and seal dialog. A labelled demo operator sign-off ticks the documents |
| **Ask PortDesk** (bottom of the page) | the visitor's own (BYOK) | Live Neuro SAN agent delegation: `portdesk_desk` hands sealing to `customs_sealing_officer` and freight to HarborQuote's network | Consent card before HarborQuote, dialog before the seal |

The video takes the zero-key path. To show the agents delegating, see
[With an API key](#with-an-api-key).

**Before recording**

1. Commit and push, so GitHub Pages serves v1.9. The `?audit=` link and the badge image
   work on the hosted site only after that. HarborQuote is unchanged in v1.9 and needs no
   redeploy.
2. Open `https://keyrook-labs.github.io/portdesk/` in a fresh window.
3. Put this link on the clipboard for the Spec Auditor step:
   `https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/`
4. In a terminal in the repo folder, type the command for the last step without running it:
   `node tools/oaw-audit/cli.mjs https://harborquote-peer.pages.dev/ --badge`

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:09 | PortDesk header; hover the **Publisher attested** pill | "PortDesk is an export clearance desk with no backend. The green pill: my browser just verified the publisher's signature." |
| 0:09–0:18 | Form PD-1: click **Cat Lai → Rotterdam**; scroll to **Duties & landed cost**, point at **Certificate saving** ($21,453.60) | "Seafood to Rotterdam. The EU–Vietnam trade agreement saves over twenty-one thousand dollars in import duty." |
| 0:18–0:35 | **Run Live 2-Origin Handshake**; point at the two origins and both calls, then the `sly_data` audit | "One click calls HarborQuote on a second origin for a voyage quote and an Incoterms split. Green crossed the wire. Amber stayed: margin floor, tax ID, nonce and costs." |
| 0:35–0:44 | Scroll up to the quote banner, click **Attach Quote to Filing**, point at **Bridge-Verified** | "One more click attaches the quote. It's bridge-verified: this exact token came from HarborQuote's origin." |
| 0:44–0:56 | **Test Leak Guard**; the crimson stamp and the struck-through keys | "Now I try to leak private values into a real call. All four are blocked before the wire, and HarborQuote still answers." |
| 0:56–1:16 | **Next: Compliance Docs** in the quote banner; tick the five documents, type the name, **Seal filing**, point at **Quote provenance**, **Sign and seal the filing** | "Only a person can tick the documents. Then I seal. It can't be undone, so a dialog shows the total and the quote's origin before Web Crypto signs." |
| 1:16–1:27 | **Simulate Tamper (+1 USD)** under the stamp, then **Restore Valid Seal** | "Add one dollar of freight to a copy. The SHA-256 no longer matches, so it's rejected. Restore it, and the seal is intact." |
| 1:27–1:32 | **Export Audit (.md)**; the note "0 private fields inside" | "One click saves the privacy audit, with no private fields in it." |
| 1:32–1:47 | New tab, paste the `?audit=` link; the Spec Auditor opens at 100 PASS with its badge; **Copy Badge (.md)** | "Any site can be audited from a link. HarborQuote scores one hundred on all twelve checks, and this badge goes into its README." |
| 1:47–1:55 | Terminal: run the `--badge` command | "The same badge from the command line. oaw-audit is MIT licensed, with no dependencies." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL> --badge` · MIT

## With an API key

To show the live agents, connect a key in AI model settings (Otari or OpenRouter) before
recording. In the 0:35 step, skip **Attach Quote to Filing**. In **Ask PortDesk**, send
"Get an ocean freight quote from HarborQuote for this shipment and attach it." and select
**Allow** on the consent card. The agent's call crosses the same action bridge, so the
freight card reads **Bridge-Verified**. In the 0:56 step, tick the documents, then send
"Preview the filing and seal it. The declarant is Nguyen Thi Lan." `portdesk_desk`
delegates to `customs_sealing_officer`, and the same seal dialog opens.

## Timing check

Rehearse once with a stopwatch. The handshake and the hosted audit wait on the network, so
start speaking as you click. If you pass 1:58, drop **Restore Valid Seal** and its last
sentence. If there is time to spare, press **Request quote** to show the page's own consent
card and choose **Don't contact HarborQuote Freight Desk**, or open BeaconGrid's probe of
PortDesk
(`https://keyrook-labs.github.io/beacongrid/?probe=https://keyrook-labs.github.io/portdesk/`)
to show its 100/100 **Attested** score from another origin.
