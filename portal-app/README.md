# Botiny portal: live front end (no build step)

Plain HTML + CSS + one ES module (`assets/app.js`), wired to `portal/API_CONTRACT.md`. The mockups in `../portal/` are untouched.

## Run
```
python3 serve.py --port 8080 --upstream https://rephrase-theme-serotonin.ngrok-free.dev
open http://localhost:8080/signin.html
```
`serve.py` serves the files and proxies `/v1/*` and `/dashboard/*` to the API, so everything is same-origin. That matters because the testnet API sends **no CORS headers**, and the session cookie is `SameSite=Strict`.

## Config
- `assets/config.js`: `apiBase` (`""` = same origin), `mode` (`live` | `sample`), `clientHeader`, `defaultChainId`.
- Runtime overrides (persisted in localStorage): `?api=https://…` and `?mode=sample|live`. The sidebar also has a live/sample toggle.
- **Sample mode** shows the static mockup content with a banner and makes no network calls.

## Auth
- SIWE (EOA `personal_sign`) via `window.ethereum`. The message is built from `GET /v1/auth/siwe/nonce` (domain, uri, chain, statement).
- The session uses the HttpOnly cookie. The `bts_` token from the verify response is also kept in `sessionStorage` and sent as `Bearer` as a fallback; if your threat model prefers cookie-only, remove that.
- Every non-GET request sends `X-Botiny-Client: portal` (CSRF).
- Smart-contract wallets are not supported; the sign-in screen says so.

## Tests
- `test_fixtures.py` renders every live page against contract-shaped fixtures (Playwright route mocks).
- `shoot.py` renders live (signed-out) and sample screens through `serve.py`.

## Deploy
The API serves this directory **live** at `/portal/` (`PORTAL_APP_DIR`), so edits here go live straight away; there's no separate copy to redeploy. Checked 2026-10-13: the deployed files byte-matched the local ones. `serve.py` and the README return 404 there.

## Live QA
- `live.mjs` (node + viem): signs in with a fresh, unfunded throwaway EOA and exercises the session reads, CSRF, one TEST suggestion and logout. It makes no payments.
- `ui.py` (Playwright + eth-account): runs the same through the real UI with an injected `window.ethereum` stub. Note: `ui.py` reads its key from /tmp/qa/throwaway.key, which has been deleted, so recreate a throwaway key before re-running it.
