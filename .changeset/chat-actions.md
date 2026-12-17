---
"@wubl/studio": patch
---

An agent's sound request that needs your approval now shows in the agent chat, right after the call that made it, with APPROVE and CANCEL and its cost, provider and prompt (folded). A new "Auto approve sample commissions" checkbox on that card, in SAMPLES › GENERATE and in SETTINGS › Sound lets such requests go ahead without asking; the cost limits still apply, and an agent can never change it. The card follows the commission to READY, CANCELLED or FAILED, and SHOW IN SAMPLES opens it in COMMISSIONS, where the approval block is smaller and prompts are folded away. Chat cards like this are a new building block (`apps/studio/src/chat-actions/`) for other decisions later.
