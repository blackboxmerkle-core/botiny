-- One API key per portal user (BE-18). The key follows the role the user signed in as:
--   advertiser => bk_adv_<48 hex>, accepted by the advertiser API (/v1/advertisers/me/*);
--   publisher  => bk_pub_<48 hex>, accepted by the publisher API (/v1/agents/me/*) and by agent search calls (X-Botiny-Key).
-- "publisher" is the portal role stored internally as 'agent_owner'. principal is the session principal: 'email:<account_id>'
-- for email accounts, a lowercase 0x address for wallet sign-ins. Regenerating replaces the row (one key per user); revoking
-- deletes it. Only sha256(key) is stored; key_hint is the non-secret prefix + last 4 characters for display.
-- (Numbered 0020 so it cannot collide with a 0018/0019 added on another branch.)
CREATE TABLE IF NOT EXISTS user_api_keys (
  principal     TEXT PRIMARY KEY,
  role          TEXT NOT NULL CHECK (role IN ('advertiser','publisher')),
  key_hash      TEXT NOT NULL UNIQUE,
  key_hint      TEXT NOT NULL,
  advertiser_id TEXT REFERENCES advertisers(advertiser_id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  calls         BIGINT NOT NULL DEFAULT 0,
  generation    INTEGER NOT NULL DEFAULT 1,
  CHECK (role <> 'advertiser' OR advertiser_id IS NOT NULL));
-- Agent searches made with a publisher key are attributed to that publisher (NULL for keyless x402 / credit-key calls).
ALTER TABLE requests ADD COLUMN IF NOT EXISTS publisher_principal TEXT;
CREATE INDEX IF NOT EXISTS requests_publisher_principal ON requests(publisher_principal) WHERE publisher_principal IS NOT NULL;
