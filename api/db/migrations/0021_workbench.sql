-- Portal workbench: test agents (free Gemini chat console wired to real Botiny queries), coarse caller origin per search,
-- simulated sales (testnet, recorded only: no balance moves), per-listing sale commission, one-time preview starter credits.
-- Coarse origin only: network class, IPv4 /16 or IPv6 /32 prefix, client software family. Never the raw IP.
ALTER TABLE requests ADD COLUMN IF NOT EXISTS caller_origin JSONB;
CREATE INDEX IF NOT EXISTS requests_received_at_idx ON requests(received_at);
CREATE INDEX IF NOT EXISTS requests_agent_id_idx ON requests(agent_id, received_at);

CREATE TABLE IF NOT EXISTS test_agents (
  agent_id     TEXT PRIMARY KEY,              -- ta_<hex>; searches carry X-Agent-Id test-agent:<agent_id>
  principal    TEXT NOT NULL,                 -- session principal that owns it (email:acc_... or 0x...)
  role         TEXT NOT NULL CHECK (role IN ('publisher','advertiser')),
  name         TEXT NOT NULL,
  listing_id   TEXT,                          -- advertiser test agents: the promotion they test
  advertiser_id TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  messages     INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS test_agents_principal ON test_agents(principal);

CREATE TABLE IF NOT EXISTS listing_sale_commission (
  listing_id        TEXT PRIMARY KEY REFERENCES listings(listing_id),
  commission_atomic BIGINT NOT NULL CHECK (commission_atomic >= 0 AND commission_atomic <= 100000000),
  set_by            TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS sim_sales (
  sale_id             TEXT PRIMARY KEY,
  request_id          TEXT NOT NULL REFERENCES requests(request_id),
  listing_id          TEXT NOT NULL,
  provider_id         TEXT NOT NULL,
  agent_id            TEXT,
  publisher_principal TEXT,
  commission_atomic   BIGINT NOT NULL,
  simulated           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, listing_id));
CREATE INDEX IF NOT EXISTS sim_sales_provider ON sim_sales(provider_id, created_at);
CREATE INDEX IF NOT EXISTS sim_sales_publisher ON sim_sales(publisher_principal, created_at);

CREATE TABLE IF NOT EXISTS starter_credits (
  advertiser_id TEXT PRIMARY KEY REFERENCES advertisers(advertiser_id),
  amount_atomic BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now());
