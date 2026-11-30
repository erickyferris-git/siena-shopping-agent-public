# Siena Shopping Agent (case study build)

A Shopping Agent on a real Shopify dev store (100 Bad Birdie products, approved for the demo) that both supports and sells. It uses a joined customer record (support tickets, Instagram DMs, orders) to change what it says. Built for the Siena product leadership case, Nov 2026. The roadmap and Product OS live at https://productos.ferrisworks.dev.

## Read first
- README.md: how the pieces connect, install, what breaks first on a real theme.
- docs/agent-plan.md: build order and every decision, with who made it and when.

## Rules the code keeps
- Identity tiers: anonymous, product (DM link token, Klaviyo email), full (sign-in, order number plus email, or an emailed code). Order data and personal details only at full. Enforced in agent/identity.mjs and agent/tools.mjs before the model runs; the eval checks it on every run.
- A DM token personalizes product help only. Tokens only in DMs, short expiry.
- A typed email is save-only until proven from the same chat or browser. Remembering on a device needs the shopper's yes.
- Anonymous shoppers' questions are logged for reporting, never used in the chat.
- Fit facts, interests and competitor mentions stay in Siena's logs, never written to Shopify or Klaviyo. Typed emails are redacted from logs.
- Brittle eval checks are fixed by adding phrasings, not by moving them to the judge.

## Load the store, in order
1. `node --env-file=.env loader/load-catalog.mjs` (catalog, resets stock)
2. `node generator/generate.mjs` (seeded synthetic data into brands/badbirdie/synthetic/)
3. `node --env-file=.env loader/load-setup.mjs` (pages, discounts, metafields)
4. `node --env-file=.env loader/load-customers.mjs`
5. `node --env-file=.env loader/load-orders.mjs` (resumable; dev stores allow 5 orders a minute)
6. `node --env-file=.env agent/reset-orders.mjs` after any demo order change

Hero customers (Maya, Marcus, Priya, Elena, Sam) live in generator/heroes.mjs and generator/store-config.mjs. eval/prompts.json depends on them; change them together. The cross-brand size table (generator/size-map.mjs) is illustrative, not real brand charts.

## Eval
`node --env-file=.env eval/run.mjs [--model ...]` runs 61 prompts with must-include and must-not facts, anchored to Black Friday, Fri Nov 27 2026 2:00 pm ET. `node eval/judge.mjs eval/out/<run>` scores them. Default model: Sonnet 5.5 at low effort.

## Metrics
`node agent/metrics.mjs --demo --html /tmp/report.html` builds the brand report from synthetic logs. Recognition is split by source (Shopify, Klaviyo, Siena-only); only Siena-only shows data no one else has.

## Writing style
Plain language, no em dashes, no buzzwords. Lead with the result.
