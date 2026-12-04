# website/ — Botiny marketing page

Static waitlist and marketing page for Botiny, added 16 October 2026. It is **not** the API, dashboard or portal. Those live on the testnet host and are linked from this page.

## What's here

- `public/index.html` — the page Firebase Hosting serves (`firebase.json` `hosting.public` is `public/`)
- `index.html` — a copy of the same file at the folder root; keep the two in sync
- `.firebaserc` — Firebase project `botiny-78823`
- `public/favicon.svg` and `public/favicon.ico` — canonical Botiny mark (added 23 November 2026)

The page uses Tailwind from a CDN, Space Grotesk and Inter, and a sprout-and-ring mark in the same family as [`../assets/brand/`](../assets/brand/). Waitlist forms post to Web3Forms. Do not commit new third-party access keys; the keys already in the HTML were part of the 16 October commit and should be treated as public form endpoints, not rotated in this documentation.

## Testnet URLs

All portal, dashboard, API, MCP and x402 links are built from one constant in `public/index.html`:

```js
window.BOTINY_API_BASE = "https://preview.botiny.blackboxmerkle.xyz";
```

Change that one line to retarget the marketing page. A small script rewrites every `[data-botiny-path]` href from it. The hardcoded `href` values are a no-JavaScript fallback and should match the constant.

Current paths on that host:

| What | Path |
|---|---|
| Portal sign-in (agent owners and advertisers, SIWE) | `/` (Caddy 302 to `/portal/signin.html`) |
| Operator dashboard (HTTP basic auth) | `/dashboard/` |
| API health | `/v1/health` |
| Terms | `/v1/terms` |
| MCP JSON-RPC (POST) | `/mcp` |
| x402 search (POST `/v1/recommend`) | `/v1/recommend` |

The live marketing hostname is `https://botiny.blackboxmerkle.xyz` (CNAME to `botiny-78823.web.app`). There is no `blackboxmerkle.com` domain. The preview root, `https://preview.botiny.blackboxmerkle.xyz/`, is the portal sign-in (Caddy 302 to `/portal/signin.html`), not this marketing page. The page's primary "Try it now" button points at that preview root.

This page only *links* to the testnet (top-level navigation). It does not call the API from the browser, so the preview API does not need CORS for the marketing origin. If a later change adds `fetch()` to the preview API, CORS must allow `https://botiny.blackboxmerkle.xyz` (and the Firebase default hosts `https://botiny-78823.web.app` and `https://botiny-78823.firebaseapp.com`). The API currently has no CORS middleware and no `CORS_ORIGINS` env var.

## Local preview

```bash
# from website/public
python3 -m http.server 8080
```

## Deploy

Deploy is a Firebase Hosting publish of `public/`. This folder has no build step and no Node toolchain. Pushing to GitHub does **not** auto-deploy; there is no GitHub Actions workflow for this site.

```bash
# from website/, signed in as an account with access to Firebase project botiny-78823
firebase deploy --only hosting --project botiny-78823
```

The API and this marketing page are separate. Feature work on the marketplace is paused; this page can still be published on its own.
