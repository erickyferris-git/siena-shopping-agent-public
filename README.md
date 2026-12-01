# Siena Shopping Agent

A shopping agent on a real Shopify store (sienashopping.myshopify.com, 100 Bad Birdie products) that both supports and sells. It uses a joined customer record (support tickets, Instagram DMs, orders) to change what it says, and it decides what it may reveal in code before the model runs.

## How it fits together

```
Instagram DM link (?siena=dmt_...)           Storefront (theme app embed: extensions/siena-widget)
          |                                     |  writes token to cart attributes (siena_dm_token)
          v                                     |  /apps/siena/*  ->  Shopify app proxy (signed)
   siena.ferrisworks.dev/p/<code>               v
          '---------------------------->  agent/server.mjs  (verifies proxy signature; customer id only from Shopify)
                                                |
                                                v
                                agent/identity.mjs  -> tier: anonymous | product | full
                                agent/context.mjs   -> facts, threads, orders allowed for that tier
                                agent/chat.mjs      -> Claude Messages API, own tool loop, streaming
                                agent/tools.mjs     -> tools gated by tier (no order tools below full)
                                agent/shop.mjs      -> live Shopify Admin API (catalog, stock, orders)
                                agent/cards.mjs     -> product cards from live catalog data
```

- **Tiers.** Signed in, verified in chat (order number plus email), or a 6-digit code emailed to the address on the order: full. DM link token or Klaviyo email: product help with fit and preferences, no orders or personal details. Otherwise anonymous.
- **Guardrails live in code.** A product-tier shopper never gets an order tool, so order data can't leak through phrasing.
- **Model.** Claude Sonnet 5.5 at low effort by default. The eval compares Opus, Sonnet and Haiku (docs/agent-plan.md).

## Install (merchant)

The agent ships as a Shopify theme app embed (`extensions/siena-widget`). The merchant adds no code to the theme.

1. Install the SienaShopper app. Today it's a custom app on one store, so no App Store listing yet.
2. Open the theme editor, then App embeds, and switch on **Siena chat**. Deep link: `https://admin.shopify.com/store/<store>/themes/current/editor?context=apps&activateAppId=0a91e60cb99179bfb24f5e42d8f49ca5/siena-chat`
3. Set title, greeting and accent color in the embed's settings. Save.

The embed loads a 1 KB loader. The widget itself comes from the widget server, so it updates with `git push`, not a theme change. Storefront calls go through the app proxy (`/apps/siena/*`), which Shopify signs, so the customer id always comes from Shopify and never from the page.

**Single store today.** The server reads one `SHOPIFY_STORE` and one app secret. A second merchant would need OAuth install with a token per shop, catalog and customer record loaded per shop, and proxy requests routed by the `shop` param that is already verified in `agent/proxy-auth.mjs`.

**What breaks first on a real theme**

- **Cart count.** Add to cart uses `/cart/add.js` and fires `cart:refresh`. Themes that don't listen for it leave the header count and cart drawer stale until reload.
- **Launcher collisions.** The launcher sits fixed at bottom right with the top z-index. That's where Shopify Inbox, cookie banners and other chat widgets sit too.
- **Password-protected or headless stores.** Behind a storefront password the agent only answers once the visitor has entered it (the demo store works this way), so a locked store hides it from shoppers. Hydrogen and other headless storefronts have no theme to embed into.
- **Brand defaults.** The embed's default title is "Bad Birdie assistant", and `data-host` is fixed in the block. Both are fine for one store but wrong for the next one.

## Run it

```
cp .env.example .env            # fill in Shopify app and Anthropic keys
npm install
npm test                        # unit tests, no network needed for most
node --env-file=.env agent/server.mjs           # widget server on :8787
node --env-file=.env eval/run.mjs               # 61-prompt eval, then node eval/judge.mjs eval/out/<run>
npm run chat -- --eval maya-01                  # CLI chat as an eval shopper
node agent/metrics.mjs --demo --html /tmp/report.html   # brand report on synthetic logs
# Agent of Record: http://localhost:8787/record/demo (synthetic store, no key)
```

The widget in `widget/` is served as-is by the server at `/widget/siena-chat.js`, so a `git push` deploys it. The theme embed only ships a small loader.

Store data lives in `brands/badbirdie/`. Committed: `synthetic/` (generated customers, orders, DMs, identity links), `load-state/` (their Shopify ids) and `demo-runtime/` (synthetic logs for the sample report). Never committed: the imported catalog and real runtime logs. See CLAUDE.md for the load order.

## Docs

- `docs/agent-plan.md`: build order, decisions and eval results, in the order they were made
- The product case, roadmap and the Shopping Agent as a bet: [Siena Product OS](https://productos.ferrisworks.dev) ([repo](https://github.com/erickyferris-git/siena-product-os))
