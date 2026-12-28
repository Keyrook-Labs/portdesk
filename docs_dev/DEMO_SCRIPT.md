# Demo script: PortDesk & HarborQuote (1:50)

Target length 1:50, hard limit 2:00. About 190 spoken words at a calm pace (about 130 words a minute).
Record at 1280×800, browser zoom 100%, no notifications.

**Before recording:** commit, push and redeploy HarborQuote first, then use the hosted sites,
so BeaconGrid can read their attestations. The Cross-Origin Wire calls `quote_voyage` and
`compare_incoterms`, which the hosted HarborQuote shares only from v1.6. Open PortDesk at
`https://keyrook-labs.github.io/portdesk/`, HarborQuote at
`https://harborquote-peer.pages.dev/` and BeaconGrid's probe of PortDesk at
`https://keyrook-labs.github.io/beacongrid/?probe=https://keyrook-labs.github.io/portdesk/`,
each in its own tab. Connect a key in AI model settings on PortDesk (Otari or OpenRouter),
or use the recorded replay. Have a terminal ready in the repo folder.

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:11 | PortDesk header, hover the **Publisher attested** pill | "This is PortDesk, an export clearance desk in Ho Chi Minh City, with no backend. The green pill means my browser just verified the publisher's signature." |
| 0:11–0:22 | Click the **Tokyo** lane, then **Rotterdam**; scroll to Duties & landed cost | "One click loads a real export lane, with duties in the destination's currency at the European Central Bank's latest rate." |
| 0:22–0:40 | **Run Live 2-Origin Handshake**; point at the two origins, both calls and the two JSON panes | "Now a live call between two origins, with no API key. PortDesk asks HarborQuote's bridge for a voyage quote and an Incoterms split. This is the JSON that crossed, and the reply." |
| 0:40–0:52 | The **`sly_data` privacy boundary audit** | "Green crossed the wire: HS codes, container, corridor, weight. Amber stayed: margin floor, tax ID, seal nonce. No matches in anything sent." |
| 0:52–1:12 | Type in chat: "Get an ocean freight quote from HarborQuote for this shipment and attach it." Consent card appears, click **Allow** | "The assistant does it with consent: a card shows what will be sent first. HarborQuote shares only reads, and PortDesk checks the quote token before attaching it." |
| 1:12–1:24 | Tick the documents, type the name, **Seal filing**, confirm dialog, stamp | "Sealing is irreversible, so it's guarded by version and amount, and I confirm it. It's signed with ECDSA P-256." |
| 1:24–1:36 | **Tamper test** link under the stamp, **Simulate Tamper (+1 USD)**, then **Restore Valid Seal** | "Change the freight by one dollar: the SHA-256 no longer matches and the seal is rejected. Restore it, and it verifies again." |
| 1:36–1:50 | BeaconGrid tab: 100/100 Attested; terminal: `node tools/oaw-audit/cli.mjs site` | "BeaconGrid's prober scores it one hundred out of one hundred, attested. And oaw-audit, our auditor, passes both sites on all twelve checks." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL>` · MIT

## If there is no API key

Replace 0:52–1:12 with **Request quote** on PortDesk's Freight card, which shows the same
consent card, and say "I allow it on a consent card" in place of the first sentence. To
show the assistant's tool calls, run the **recorded replay** and say once: "This is the
recorded replay, so no key is needed."

## Timing check

Rehearse once with a stopwatch. If you pass 1:50, cut the lane segment (0:11–0:22) first.
If there is time to spare, load **Tight-Margin Stress Test** before the handshake: the
margin check turns amber for you alone, and the audit still finds nothing.
