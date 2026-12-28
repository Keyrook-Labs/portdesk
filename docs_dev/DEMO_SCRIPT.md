# Demo script: PortDesk & HarborQuote (1:50)

Target length 1:50, hard limit 2:00. About 240 spoken words at a calm pace (about 130 words a minute).
Record at 1280×800, browser zoom 100%, no notifications.

**Before recording:** run `node scripts/serve.mjs`. Open PortDesk at
`http://127.0.0.1:8080/` and HarborQuote at `http://localhost:8081/` in two tabs. Connect
a key in AI model settings on PortDesk (Otari or OpenRouter), or use the recorded replay.
Have a terminal ready in the repo folder.

| Time | Screen | Voice-over |
| --- | --- | --- |
| 0:00–0:12 | PortDesk masthead and manifest | "This is PortDesk, an export clearance desk for a seafood exporter in Ho Chi Minh City. It's an Open Agentic Website: the assistant runs in my browser, on my own key, with no backend." |
| 0:12–0:27 | Manifest, then Duties & landed cost | "The filing has shrimp and tuna for Rotterdam under CIF. PortDesk classifies each line, applies the EVFTA preferential rate, and splits every charge between exporter and buyer." |
| 0:27–0:50 | Type in chat: "Get an ocean freight quote from HarborQuote for this shipment and attach it." Consent card appears. Click **Allow**. | "I ask for freight. PortDesk's agent needs HarborQuote, a different site on a different origin. Before anything leaves, the runtime shows a consent card: the partner, its link, and exactly what will be sent. I allow it." |
| 0:50–1:05 | Freight card fills with the HarborQuote quote and token | "The request goes through HarborQuote's action bridge, which only shares read actions. The quote comes back with a token, and PortDesk re-checks the lane, cargo and validity before attaching it." |
| 1:05–1:20 | Confidential ledger, then **Preview filing** with the "Private to you" note | "The exporter's tax ID, costs and margin floor sit behind a sly_data boundary. The margin check shows up here for me only. The LLM never sees it, and HarborQuote never gets it." |
| 1:20–1:32 | Type the declarant name, **Seal filing**, confirm dialog, stamp | "Sealing is irreversible, so it's guarded by version and amount, and I confirm it myself. The seal is an ECDSA P-256 signature over the manifest digest." |
| 1:32–1:50 | Terminal: `node tools/oaw-audit/cli.mjs site`, then `peer`; then the **Spec Auditor** drawer | "To prove all this, we built oaw-audit: twelve checks against MVP profile 0.3, from an unmodified runtime and callerOrigins scope to the sly_data boundary and hosting headers. Both sites score 12 out of 12. It runs on any folder or live URL, from the CLI or right in the page." |

**End card (on screen, no voice):** repository URL · `node scripts/serve.mjs` ·
`node tools/oaw-audit/cli.mjs <folder | URL>` · MIT

## If there is no API key

Replace 0:27–1:32 with **Run the recorded replay** on PortDesk. The replay plays back the
same tool calls against the page's real actions and HarborQuote's real bridge, and you
still click the consent card and the seal dialog. Keep the same voice-over and say once:
"This is the recorded replay, so no key is needed."

## Timing check

Rehearse once with a stopwatch. If you pass 1:50, cut the second sentence of the
0:12–0:27 segment first, then the last sentence of the oaw-audit segment.
