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
- Email accounts (`assets/email.js`): sign in / create account / forgot password in the `data-email-slot` on sign-in and advertiser sign-up step 1; `#verify=` and `#reset=` links are handled on `signin.html` (the token is stripped from the URL, the password is typed again to confirm). The form only appears when `GET /v1/auth/email/config` says `enabled`; in test mode a banner says no email is sent. Email advertisers accept the ToS with a tick box; prepaying still needs a wallet.
- SIWE (`personal_sign`). Wallets are found with EIP-6963 (`assets/wallet.js`; falls back to `window.ethereum` when nothing announces itself) and listed by name on sign-in and advertiser sign-up step 1; top-up and the ToS signature reuse the wallet that holds the session address. With no wallet the page says so plainly (mobile gets wallet-app links). `[data-email-slot]` marks where the email sign-up option goes; adding an element with `data-email-signin` switches the 'sign up with email instead' wording on. The message is built from `GET /v1/auth/siwe/nonce` (domain, uri, chain, statement).
- The session uses the HttpOnly cookie. The `bts_` token from the verify response is also kept in `sessionStorage` and sent as `Bearer` as a fallback; if your threat model prefers cookie-only, remove that.
- Every non-GET request sends `X-Botiny-Client: portal` (CSRF).
- Smart-contract wallets (ERC-1271, and ERC-6492 for undeployed ones) are verified server-side with viem's public client on a testnet RPC for the chain in the signed message (`api/src/sigverify.ts`; `CONTRACT_SIG_VERIFY=off` disables the RPC call for hermetic tests). Only wallets that expose an injected / EIP-6963 provider can sign in from this page; WalletConnect is not offered.

## Tests
- `test_fixtures.py` renders every live page against contract-shaped fixtures (Playwright route mocks).
- `shoot.py` renders live (signed-out) and sample screens through `serve.py`.

## Deploy
The API serves this directory **live** at `/portal/` (`PORTAL_APP_DIR`), so edits here go live straight away; there's no separate copy to redeploy. Checked 2026-10-13: the deployed files byte-matched the local ones. `serve.py` and the README return 404 there.

## Live QA
- `live.mjs` (node + viem): signs in with a fresh, unfunded throwaway EOA and exercises the session reads, CSRF, one TEST suggestion and logout. It makes no payments.
- `ui.py` (Playwright + eth-account): runs the same through the real UI with an injected `window.ethereum` stub. Note: `ui.py` reads its key from /tmp/qa/throwaway.key, which has been deleted, so recreate a throwaway key before re-running it.
