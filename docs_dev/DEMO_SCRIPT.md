# Demo script: PortDesk & HarborQuote v1.8 (1:56)

Target length 1:56, hard limit 2:00. About 200 spoken words at a calm pace (about 130 words
a minute). Record at 1280×800, browser zoom 100%, no notifications. No API key is needed.

**Before recording**

1. Commit and push, so GitHub Pages serves v1.8. The `?audit=` link and the badge image
   work on the hosted site only after that. HarborQuote is unchanged in v1.8 and needs no
   redeploy.
2. Open `https://keyrook-labs.github.io/portdesk/` in a fresh window.
3. Put this link on the clipboard for the Spec Auditor step:
   `https://keyrook-labs.github.io/portdesk/?audit=https://harborquote-peer.pages.dev/`
4. In a terminal in the repo folder, type the command for the last step without running it:
   `node tools/oaw-audit/cli.mjs https://harborquote-peer.pages.dev/ --badge`

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:10 | PortDesk header; hover the **Publisher attested** pill | "PortDesk is an export clearance desk with no backend. The green pill: my browser just verified the publisher's signature." |
| 0:10–0:22 | Form PD-1: click **Cat Lai → Rotterdam**; scroll to **Duties & landed cost**, point at **Certificate saving** ($21,453.60) | "Form PD-1, seafood to Rotterdam. Claiming the EU–Vietnam trade agreement saves over twenty-one thousand dollars in import duty." |
| 0:22–0:40 | **Run Live 2-Origin Handshake**; point at the two origins and both calls, then the `sly_data` audit | "One click calls HarborQuote on a second origin for a voyage quote and an Incoterms split. Green is what crossed. Amber stayed: margin floor, tax ID, nonce and costs." |
| 0:40–0:54 | **Test Leak Guard**; the crimson stamp and the struck-through keys | "Now I try to leak them into a real call. All four are blocked before the wire. Zero private bytes cross, and HarborQuote still answers." |
| 0:54–1:14 | **Request quote** → consent card → **Send this request**; tick the five documents, type the name, **Seal filing** → **Sign and seal the filing** | "I ask for a quote, and a consent card shows exactly what will be sent. Then I seal. It can't be undone, so I confirm it, and Web Crypto signs it with ECDSA P-256." |
| 1:14–1:26 | **Simulate Tamper (+1 USD)** under the stamp, then **Restore Valid Seal** | "Add one dollar of freight to a copy. The SHA-256 no longer matches, so it's rejected. Restore it, and the seal is intact." |
| 1:26–1:33 | **Export Audit (.md)**; the note "0 private fields inside" | "One click saves the clearance and privacy audit, with no private fields in it." |
| 1:33–1:47 | New tab, paste the `?audit=` link; the Spec Auditor opens at 100 PASS with its badge; **Copy Badge (.md)** | "Any site can be audited from a link. HarborQuote scores one hundred on all twelve checks, and this badge goes into its README." |
| 1:47–1:56 | Terminal: run the `--badge` command | "The same badge from the command line. oaw-audit is MIT licensed, with no dependencies." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL> --badge` · MIT

## With an API key

To show the assistant, connect a key in AI model settings (Otari or OpenRouter) before
recording. In the 0:54 step, replace **Request quote** with this chat message and select
**Allow** on the consent card: "Get an ocean freight quote from HarborQuote for this
shipment and attach it." The voice-over stays the same.

## Timing check

Rehearse once with a stopwatch. The handshake and the hosted audit wait on the network, so
start speaking as you click. If you pass 1:58, drop **Restore Valid Seal** and its last
sentence. If there is time to spare, open BeaconGrid's probe of PortDesk
(`https://keyrook-labs.github.io/beacongrid/?probe=https://keyrook-labs.github.io/portdesk/`)
to show its 100/100 **Attested** score from another origin.
