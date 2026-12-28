# Demo script: PortDesk & HarborQuote (1:50)

Target length 1:50, hard limit 2:00. About 190 spoken words at a calm pace (about 130 words a minute).
Record at 1280×800, browser zoom 100%, no notifications.

**Before recording:** commit, push and redeploy HarborQuote first, then use the hosted sites,
so BeaconGrid can read their attestations: PortDesk at
`https://keyrook-labs.github.io/portdesk/`, HarborQuote at
`https://harborquote-peer.pages.dev/` and BeaconGrid's probe of PortDesk at
`https://keyrook-labs.github.io/beacongrid/?probe=https://keyrook-labs.github.io/portdesk/`,
each in its own tab. Connect a key in AI model settings on PortDesk (Otari or OpenRouter),
or use the recorded replay. Have a terminal ready in the repo folder.

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:13 | PortDesk header, hover the **Publisher attested** pill | "This is PortDesk, an export clearance desk in Ho Chi Minh City, with no backend. The green pill means my browser just verified the publisher's signature." |
| 0:13–0:29 | Click the **Tokyo** lane, then **Felixstowe**; scroll to Duties & landed cost | "One click loads a real export lane: tuna and squid to Tokyo in yen, or prawns to Felixstowe in pounds, at the European Central Bank's latest rate, with the trade agreement's saving." |
| 0:29–0:40 | Container load gauge, then the journey bar | "The load gauge says these prawns need two reefers. The journey tracks cargo, freight, documents and seal." |
| 0:40–1:02 | Type in chat: "Get an ocean freight quote from HarborQuote for this shipment and attach it." Consent card appears, click **Allow** | "For freight, PortDesk's agent asks HarborQuote, a different site. A consent card shows what will be sent first. HarborQuote's action bridge shares only reads, and PortDesk checks the quote token before attaching it." |
| 1:02–1:10 | HarborQuote tab, click the Felixstowe lane, voyage schedule | "HarborQuote draws the lane as a voyage: cutoff, sea days, congestion and arrival." |
| 1:10–1:22 | PortDesk, tick the documents, type the name, **Seal filing**, confirm dialog, stamp | "Sealing is irreversible, so it's guarded by version and amount, and I confirm it. The certificate is signed with ECDSA P-256." |
| 1:22–1:35 | **Start a new filing**, click **Tight-Margin Stress Test**, "What leaves your browser" card | "This lane is a thin-margin order. The check turns amber, for me only. The model hears just 'warn', and HarborQuote never sees a cost or tax ID." |
| 1:35–1:50 | BeaconGrid tab: 100/100 Attested; terminal: `node tools/oaw-audit/cli.mjs site` | "BeaconGrid's prober scores it one hundred out of one hundred, attested. And oaw-audit, our auditor, passes both sites on all twelve checks." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL>` · MIT

## If there is no API key

Replace 0:40–1:02 with **Request quote** on PortDesk's Freight card, which shows the same
consent card, and keep the voice-over. To show the assistant's tool calls, run the
**recorded replay** and say once: "This is the recorded replay, so no key is needed."

## Timing check

Rehearse once with a stopwatch. If you pass 1:50, cut the second sentence of the
0:29–0:40 segment first, then the HarborQuote voyage segment.
