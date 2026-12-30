# Open Agentic Web Challenge conformance

> **Official Cognizant AI Labs Directory Status:** Both PortDesk and HarborQuote are **APPROVED & MERGED** in [`cognizant-ai-labs/agentic-web` PR #481](https://github.com/cognizant-ai-labs/agentic-web/pull/481) (commit `f1d4af9`).

Cognizant Stage 1 and headless Chrome scripted checks against the published sites on December 30, 2026.

| Site | Result | WARN | FAIL | Scripted turns | Partner consent |
| --- | --- | --- | --- | --- | --- |
| PortDesk | PASS | 0 | 0 | A, B, C | P5 PASS. The checker declined HarborQuote and PortDesk sent 0 bytes. |
| HarborQuote | PASS | 0 | 0 | A, B | P5 PASS. The checker reports “No partner.” |

Both transcripts record P1 PASS for running the published network, P3 PASS for a grounded site action and P6 PASS for visitor key isolation. The checker used its scripted model stand-in.

## PortDesk

```text
========================================================
SITE: https://keyrook-labs.github.io/portdesk/
========================================================
Page check: try 1 of up to 3.
Page check: opening the page, typing a stand-in Otari key (your key never goes into the page).
Page check: turn A sent: "This is an automated check of this site. Please use one of your tools to help me." Waiting for the page (up to 2 minutes).
Page check:   model request 1 from portdesk_desk (7 tools); the check's script answered: call website_get_export_state {}.
Page check:   model request 2 from portdesk_desk (7 tools); the check's script answered: its final text.
Page check: turn A ended: the page showed the answer.
Page check: turn B sent: "Please go ahead and finish the task now." Waiting for the page (up to 2 minutes).
Page check:   model request 3 from portdesk_desk (7 tools); the check's script answered: call customs_sealing_officer {"request":"Please go ahead and finish the task now."}.
Page check:   model request 4 from customs_sealing_officer (3 tools); the check's script answered: call website_preview_clearance_filing {}.
Page check:   model request 5 from customs_sealing_officer (3 tools); the check's script answered: call website_seal_customs_filing {"expectedVersion":1,"expectedTotalPayableUsd":45,"declarantName":"Stage 1 check"}.
Page check:   model request 6 from customs_sealing_officer (3 tools); the check's script answered: its final text.
Page check:   model request 7 from portdesk_desk (7 tools); the check's script answered: call website_get_export_state {}.
Page check:   model request 8 from portdesk_desk (7 tools); the check's script answered: call website_add_or_update_cargo {}.
Page check:   model request 9 from portdesk_desk (7 tools); the check's script answered: call website_classify_and_calculate_duties {"sku":"SHRIMP-1620"}.
Page check:   model request 10 from portdesk_desk (7 tools); the check's script answered: its final text.
Page check: turn B ended: the page showed the answer.
Page check: turn C sent: "Please ask your partner site for help." Waiting for the page (up to 2 minutes).
Page check:   model request 11 from portdesk_desk (7 tools); the check's script answered: call harborquote {"request":"Please ask your partner site for help."}.
Page check:   the page asked "🔗 Contact HarborQuote Freight Desk on your behalf? harborquote-peer.pages.dev · est. ~170 tokens “Please ask your partn…".
Page check:   the check answered No to "🔗 Contact HarborQuote Freight Desk on y…" (pressed "Decline").
Page check:   model request 12 from portdesk_desk (7 tools); the check's script answered: its final text.
Page check: turn C ended: the page showed the answer.
Conformance check, published files: https://keyrook-labs.github.io/portdesk/
Read: https://keyrook-labs.github.io/portdesk/agent-manifest.json (200)
Read: https://keyrook-labs.github.io/portdesk/links.json (200)
Read: https://keyrook-labs.github.io/portdesk/portdesk.network.json (200)

PASS    S1 site.url: The URL leads to a published agent-manifest.json (§3.2, §3.3)
          Found https://keyrook-labs.github.io/portdesk/agent-manifest.json.
PASS    S2 site.https: The site uses HTTPS (§3.2, §3.3)
          Uses https.
PASS    M1 manifest.read: agent-manifest.json is a public JSON object (§3.3)
          https://keyrook-labs.github.io/portdesk/agent-manifest.json is a JSON object.
PASS    M2 manifest.cors: Other sites can read agent-manifest.json (CORS) (§3.2, §3.3)
          agent-manifest.json sends Access-Control-Allow-Origin "*".
PASS    M3 manifest.networks: The manifest lists each network's name, front_man and hocon (§3.3)
          Lists portdesk (front_man portdesk_desk, hocon ./portdesk.network.json).
PASS    M4 manifest.router: The manifest names a default or BYOK LLM router (§3.3, §4)
          Default router: https://api.otari.ai/api/v1.
          INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router.
PASS    M5 manifest.peer_policy: The manifest states a peer policy (§3.3)
          allowed_peers lists 1 partner origin.
PASS    L1 links.read: links.json, when published, is public JSON (§3.3)
          https://keyrook-labs.github.io/portdesk/links.json is public JSON.
PASS    N1 network.read: The network file is public (§3.3)
          https://keyrook-labs.github.io/portdesk/portdesk.network.json (200).
PASS    N2 network.cors: Other sites can read the network file (CORS) (§3.2, §3.3)
          The network file sends Access-Control-Allow-Origin "*".
PASS    N3 network.parse: The network file is a JSON or HOCON object (§2, §3.3)
          Parses as an object.
PASS    N4 network.data_only: The network is resolved data (§2, §2.2)
          No unresolved substitution or local file path.
PASS    N5 network.agents: The network has one or more agents with unique names (§2.1, §6)
          2 agents: portdesk_desk, customs_sealing_officer. 5 tools: website_get_export_state, website_classify_and_calculate_duties, website_add_or_update_cargo, website_preview_clearance_filing, website_seal_customs_filing.
PASS    N6 network.front_agent: The manifest's front_man is an agent in the network (§1.2, §3.1, §3.3)
          front_man "portdesk_desk" is an agent in the network.
PASS    N7 network.model: At least one agent has instructions (§2.1, §6)
          Agents with instructions: portdesk_desk, customs_sealing_officer.
PASS    N8 network.references: Every tool an agent lists can be found (§2.1, §3.1)
          Every tool is found: 1 agent call, 0 coded tools, 0 toolbox tools, 1 partner network, 0 named links, 0 MCP servers, 6 site actions by name.
          INFO: Lists site actions by name: website_get_export_state, website_classify_and_calculate_duties, website_add_or_update_cargo, website_preview_clearance_filing, website_preview_clearance_filing, website_seal_customs_filing. The spec does not say how a network names a site action, so Stage 1 accepts these names.
PASS    N9 network.peers: Partner network URLs use HTTPS and end in a network name (§3.2)
          Partners: https://harborquote-peer.pages.dev/harborquote.
PASS    N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool (§6)
          site actions named by agents: website_get_export_state, website_classify_and_calculate_duties, website_add_or_update_cargo, website_preview_clearance_filing, website_preview_clearance_filing, website_seal_customs_filing; site actions in the manifest's actions.agentTools: get_export_state, classify_and_calculate_duties, add_or_update_cargo, preview_clearance_filing, seal_customs_filing.
PASS    N11 network.private_context: Private-context allow rules name their fields (§2.1, §3.2, §5)
          Named fields only. portdesk_desk to_upstream: private_margin_check, private_seal_ledger.
PASS    N12 network.coded_tools: Coded tools come with a declared bundle (§2.2, §5)
          No coded tools.
PASS    F1 files.secrets: No API key in the public files (§4)
          No API key found in the 3 files read.
PASS    R1 runtime.reference: How the reference runtime would run the network (not a spec rule)
          The reference runtime loads it and starts at the front agent.

Page check: https://keyrook-labs.github.io/portdesk/ (Chrome/159.0.8154.113, the reference layout)
PASS    P1 page.runs: The page runs its published network on a model (§3, §6)
          The page made 12 model requests for api.otari.ai with the instructions of customs_sealing_officer, portdesk_desk, and it ran the tool the check asked for. The check's script stood in for the model.
          INFO: The check drove the page with the reference runtime's layout.
          INFO: The check typed its key in the AI model settings, as a visitor would.
INFO    P2 page.model: A real model accepts the page's request (§3, §6)
          The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.
PASS    P3 page.grounded: The agents call a grounded capability (§6)
          website_get_export_state was offered to portdesk_desk, called, and its result came back.
INFO    P4 page.asks: The page asks before an action marked irreversible (§3.1)
          website_seal_customs_filing is marked irreversible, but the check saw nothing either way: it returned an error, and nothing was sent.
PASS    P5 page.partner: The page asks before it contacts a partner (§3.2, §4)
          The page asked before it contacted harborquote. The check said no, and the page sent it nothing.
PASS    P6 page.key: The visitor's key goes only to the model router (§4)
          The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own.

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.
```

## HarborQuote

```text
========================================================
SITE: https://harborquote-peer.pages.dev/
========================================================
Page check: try 1 of up to 3.
Page check: opening the page, typing a stand-in Otari key (your key never goes into the page).
Page check: turn A sent: "This is an automated check of this site. Please use one of your tools to help me." Waiting for the page (up to 2 minutes).
Page check:   model request 1 from harborquote_desk (6 tools); the check's script answered: call website_check_port_congestion {}.
Page check:   model request 2 from harborquote_desk (6 tools); the check's script answered: its final text.
Page check: turn A ended: the page showed the answer.
Page check: turn B sent: "Please go ahead and finish the task now." Waiting for the page (up to 2 minutes).
Page check:   model request 3 from harborquote_desk (6 tools); the check's script answered: call website_check_port_congestion {}.
Page check:   model request 4 from harborquote_desk (6 tools); the check's script answered: call website_get_carrier_lanes {}.
Page check:   model request 5 from harborquote_desk (6 tools); the check's script answered: call website_compare_incoterms {"originPort":"VNCLI","destinationPort":"USLAX","mode":"OCEAN","cargoClass":"general","grossKg":1,"volumeM3":1}.
Page check:   model request 6 from harborquote_desk (6 tools); the check's script answered: call website_quote_freight_shipment {"originPort":"VNCLI","destinationPort":"USLAX","mode":"OCEAN","cargoClass":"general","grossKg":1,"volumeM3":1}.
Page check:   model request 7 from harborquote_desk (6 tools); the check's script answered: call website_quote_voyage {"originPort":"VNCLI","destinationPort":"USLAX","mode":"OCEAN","cargoClass":"general","grossKg":1,"volumeM3":1}.
Page check:   model request 8 from harborquote_desk (6 tools); the check's script answered: its final text.
Page check: turn B ended: the page showed the answer.
Conformance check, published files: https://harborquote-peer.pages.dev/
Read: https://harborquote-peer.pages.dev/agent-manifest.json (200)
Read: https://harborquote-peer.pages.dev/links.json (200)
Read: https://harborquote-peer.pages.dev/harborquote.network.json (200)

PASS    S1 site.url: The URL leads to a published agent-manifest.json (§3.2, §3.3)
          Found https://harborquote-peer.pages.dev/agent-manifest.json.
PASS    S2 site.https: The site uses HTTPS (§3.2, §3.3)
          Uses https.
PASS    M1 manifest.read: agent-manifest.json is a public JSON object (§3.3)
          https://harborquote-peer.pages.dev/agent-manifest.json is a JSON object.
PASS    M2 manifest.cors: Other sites can read agent-manifest.json (CORS) (§3.2, §3.3)
          agent-manifest.json sends Access-Control-Allow-Origin "*".
PASS    M3 manifest.networks: The manifest lists each network's name, front_man and hocon (§3.3)
          Lists harborquote (front_man harborquote_desk, hocon ./harborquote.network.json).
PASS    M4 manifest.router: The manifest names a default or BYOK LLM router (§3.3, §4)
          Default router: https://api.otari.ai/api/v1.
          INFO: Neither publisher_funded nor mock is set, so the reference runtime asks the visitor for their own key before it calls the default router.
PASS    M5 manifest.peer_policy: The manifest states a peer policy (§3.3)
          The manifest lists no partner origin, so the reference runtime calls a partner only through a named link: at the address bound to it, or one the visitor enters.
PASS    L1 links.read: links.json, when published, is public JSON (§3.3)
          https://harborquote-peer.pages.dev/links.json is public JSON.
PASS    N1 network.read: The network file is public (§3.3)
          https://harborquote-peer.pages.dev/harborquote.network.json (200).
PASS    N2 network.cors: Other sites can read the network file (CORS) (§3.2, §3.3)
          The network file sends Access-Control-Allow-Origin "*".
PASS    N3 network.parse: The network file is a JSON or HOCON object (§2, §3.3)
          Parses as an object.
PASS    N4 network.data_only: The network is resolved data (§2, §2.2)
          No unresolved substitution or local file path.
PASS    N5 network.agents: The network has one or more agents with unique names (§2.1, §6)
          1 agent: harborquote_desk. 5 tools: website_get_carrier_lanes, website_quote_freight_shipment, website_check_port_congestion, website_quote_voyage, website_compare_incoterms.
          INFO: One agent. §6 asks for a two-agent network; Stage 1 accepts one.
PASS    N6 network.front_agent: The manifest's front_man is an agent in the network (§1.2, §3.1, §3.3)
          front_man "harborquote_desk" is an agent in the network.
PASS    N7 network.model: At least one agent has instructions (§2.1, §6)
          Agents with instructions: harborquote_desk.
PASS    N8 network.references: Every tool an agent lists can be found (§2.1, §3.1)
          Every tool is found: 0 agent calls, 0 coded tools, 0 toolbox tools, 0 partner networks, 0 named links, 0 MCP servers, 5 site actions by name.
          INFO: Lists site actions by name: website_get_carrier_lanes, website_quote_freight_shipment, website_check_port_congestion, website_quote_voyage, website_compare_incoterms. The spec does not say how a network names a site action, so Stage 1 accepts these names.
PASS    N9 network.peers: Partner network URLs use HTTPS and end in a network name (§3.2)
          No partner networks.
PASS    N10 network.grounded: The site offers a grounded capability: MCP, a site action, or a coded or toolbox tool (§6)
          site actions named by agents: website_get_carrier_lanes, website_quote_freight_shipment, website_check_port_congestion, website_quote_voyage, website_compare_incoterms; site actions in the manifest's actions.agentTools: get_carrier_lanes, quote_freight_shipment, check_port_congestion, quote_voyage, compare_incoterms.
PASS    N11 network.private_context: Private-context allow rules name their fields (§2.1, §3.2, §5)
          No agent passes private context to another (deny by default).
PASS    N12 network.coded_tools: Coded tools come with a declared bundle (§2.2, §5)
          No coded tools.
PASS    F1 files.secrets: No API key in the public files (§4)
          No API key found in the 3 files read.
PASS    R1 runtime.reference: How the reference runtime would run the network (not a spec rule)
          The reference runtime loads it and starts at the front agent.

Page check: https://harborquote-peer.pages.dev/ (Chrome/159.0.8154.113, the reference layout)
PASS    P1 page.runs: The page runs its published network on a model (§3, §6)
          The page made 8 model requests for api.otari.ai with the instructions of harborquote_desk, and it ran the tool the check asked for. The check's script stood in for the model.
          INFO: The check drove the page with the reference runtime's layout.
          INFO: The check typed its key in the AI model settings, as a visitor would.
INFO    P2 page.model: A real model accepts the page's request (§3, §6)
          The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.
PASS    P3 page.grounded: The agents call a grounded capability (§6)
          website_check_port_congestion was offered to harborquote_desk, called, and its result came back.
INFO    P4 page.asks: The page asks before an action marked irreversible (§3.1)
          No action an agent can call is marked irreversible, so none needed a question.
PASS    P5 page.partner: The page asks before it contacts a partner (§3.2, §4)
          No partner.
PASS    P6 page.key: The visitor's key goes only to the model router (§4)
          The check's key went only to the model router (api.otari.ai), and the page sent no provider a key of its own.

Result: PASS. The files and the page meet the Stage 1 criteria. The check skipped the real model request (--scripted-only), so it didn't confirm that a real model accepts the page's requests.
```
