# Botiny testnet host — redeploy and domain cutover

Deploy root: `/home/botiny/botiny`
Public URL (today): `https://preview.botiny.blackboxmerkle.xyz` (bare IP still served at `http://77.216.191.89`)
Compose project: `botiny` (restart: unless-stopped)

## Redeploy (code or image)

From a checkout of this repo, with SSH access as `botiny@77.216.191.89`:

```bash
# 0. Back up the database first (keep the dump)
ssh botiny@77.216.191.89 'cd ~/botiny && mkdir -p backups && docker compose exec -T postgres pg_dump -U agent -Fc botiny > backups/botiny-$(date +%Y%m%d-%H%M).dump'

# 1. Sync the app directories (no .git, no .env, no node_modules, no logs)
for d in api crawler click-server portal-app ops; do
  rsync -az --delete --exclude 'node_modules/' --exclude '.env' --exclude 'logs/' \
    $d/ botiny@77.216.191.89:~/botiny/$d/
done
rsync -az --delete website/public/ botiny@77.216.191.89:~/botiny/website/public/
# deploy/ holds the Dockerfile, compose file, Caddyfile and .dockerignore (stored as dockerignore)
scp deploy/Dockerfile deploy/docker-compose.yml deploy/Caddyfile botiny@77.216.191.89:~/botiny/
scp deploy/dockerignore botiny@77.216.191.89:~/botiny/.dockerignore
# The build commit is baked into the image (shown in the /demo footer and at /demo/version)
git rev-parse --short HEAD | ssh botiny@77.216.191.89 'cat > ~/botiny/api/BUILD_COMMIT'

# 2. Rebuild and restart (migrations run when the API starts)
ssh botiny@77.216.191.89 'cd ~/botiny && docker compose build api sim-agents && docker compose --profile sim up -d --remove-orphans && docker builder prune -f'
```

Keep `/home/botiny/botiny/.env` (0600) untouched.

Database volume `pgdata` is preserved across rebuilds. Do not run `docker compose down -v` unless you intend to destroy the database.

## Logs and status

```bash
ssh botiny@77.216.191.89 'cd ~/botiny && docker compose ps && docker compose logs --tail=100 api crawler caddy postgres'
```

## Restore the catalogue again (destructive)

```bash
cd ~/botiny
docker compose stop api crawler
docker compose exec -T postgres psql -U agent -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='botiny';"
docker compose exec -T postgres dropdb -U agent botiny
docker compose exec -T postgres createdb -U agent botiny
docker compose exec -T postgres psql -U agent -d botiny -v ON_ERROR_STOP=1 < backups/pre-feed-0011.sql
docker compose up -d api crawler
# API start applies migrations 0011 and 0012
```

## Domain and HTTPS (already on preview.botiny.blackboxmerkle.xyz)

To point a second hostname (for example botiny.si) at this server later

1. Create an A record (and AAAA if the server has IPv6) for the hostname, pointing at `77.216.191.89`.
2. On the server, edit `/home/botiny/botiny/Caddyfile`: change the site address from `:80` to the hostname, for example:

   ```
   botiny.si {
     encode gzip
     header -Server
     @api path /v1/* /api/* /dashboard /dashboard/* /portal /portal/* /mcp /c/* /r/* /advertiser /.well-known/*
     handle @api { reverse_proxy api:8402 }
     @root path / /index.html
     handle @root { redir * /portal/signin.html 302 }
     handle { root * /usr/share/caddy/website; file_server }
   }
   ```

3. In `/home/botiny/botiny/.env` set:

   `PUBLIC_BASE_URL=https://<hostname>`
   `SIWE_DOMAIN=<hostname>`
   `CLICK_SHORT_BASE=https://<hostname>/c`

4. If ufw has been enabled, allow 80 and 443 (22 must stay allowed).
5. `cd ~/botiny && docker compose up -d` — Caddy obtains a Let's Encrypt certificate automatically.

## Secrets

Server env: `/home/botiny/botiny/.env` (mode 0600). A copy of the generated and reused server secrets is on the operator box at `/workspace/botiny/deploy/botiny-server-secrets.env` (0600; a symlink remains at `/workspace/botiny-server-secrets.env`). The payer key is not on the server.

## Demo chat app (/demo) and its dashboard (/demo/admin)

- Served by the api container (routes in `api/src/demo.ts`, pages in `api/public/demo/`); Caddy routes `/demo` and `/demo/*` to the api.
- Server-only env: `~/botiny/demo.env` (0600, loaded by the api service) holds `GEMINI_API_KEY`, the demo agent payer key and the provider address.
  The dummy provider's own key is in `~/botiny/demo-provider.env` (0600, not loaded by any container). Never commit either file.
- `/demo/admin` uses the operator dashboard login (`DASHBOARD_USER` / `DASHBOARD_PASSWORD` from `.env`).
- The demo advertiser `adv:demo-showcase` is run by the sim-agents service (bids, click incentives, small capped top-ups).
- The wallet monitor watches the demo payer (low below 0.5 USDC). To refill it, send test USDC from the sim wallet.


## Publisher keys for agent calls (BE-18) — required at deploy

`POST /v1/recommend` and `POST /mcp` now REQUIRE a publisher API key (`X-Botiny-Key: bk_pub_…`), checked before payment.
Botiny's own agents need keys held by service publishers. Generate them on the server (the key is written to the env file, 0600, never printed):

```
docker compose exec -T api npx tsx scripts/issue-service-key.ts demo-chat /tmp/k.env DEMO_PUBLISHER_KEY   # then move the line into ~/botiny/.env
```
Simplest: run the script in a one-off container with the env files mounted, once per consumer:
- `demo-chat`   -> `DEMO_PUBLISHER_KEY`  in the api service env (`~/botiny/.env`), restart api
- `sim-agents`  -> `SIM_PUBLISHER_KEY`   in `~/botiny/sim.env`, restart sim-agents
- optional `admin-try` -> `ADMIN_TRY_PUBLISHER_KEY` (dashboard "Try a search")
Run the migration (0020) first. Deploy order: issue keys + set env, then deploy; otherwise the demo and sims get 401 until set.
Re-running the script rotates that key. `AGENT_KEY_REQUIRED=0` disables the requirement (dev/tests only). Add `/admin /admin/*` to the Caddy API paths (deploy/Caddyfile does).

