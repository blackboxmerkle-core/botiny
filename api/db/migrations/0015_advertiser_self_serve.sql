-- Self-serve advertisers: an advertiser account created by a wallet (SIWE session), with no operator-issued API key.
-- Additive: the API-key path is untouched (api_key_hash stays UNIQUE; NULL means "no key was ever issued").
ALTER TABLE advertisers ALTER COLUMN api_key_hash DROP NOT NULL;
ALTER TABLE advertisers ADD COLUMN IF NOT EXISTS created_via TEXT NOT NULL DEFAULT 'api_key' CHECK (created_via IN ('api_key','self_serve'));
ALTER TABLE advertisers ADD COLUMN IF NOT EXISTS wallet TEXT;
ALTER TABLE advertisers ADD COLUMN IF NOT EXISTS signup_ip_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS advertisers_wallet_uq ON advertisers(wallet) WHERE wallet IS NOT NULL;
-- Advertiser ToS acceptance at sign-up: the wallet signs (personal_sign) a message naming the ToS version and its sha256.
-- Top-ups then carry the existing nonce-bound proof (keccak256(tosHash || requestHash || salt)); both are kept.
CREATE TABLE IF NOT EXISTS advertiser_tos_acceptances (
  id            BIGSERIAL PRIMARY KEY,
  advertiser_id TEXT NOT NULL REFERENCES advertisers(advertiser_id),
  wallet        TEXT NOT NULL,
  tos_kind      TEXT NOT NULL DEFAULT 'advertiser',
  tos_version   INT NOT NULL,
  tos_hash      TEXT NOT NULL,
  message       TEXT NOT NULL,
  signature     TEXT NOT NULL,
  accepted_at   TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS advertiser_tos_acc_adv ON advertiser_tos_acceptances(advertiser_id);
-- Optional total spend cap per campaign (listing): once impression spend since the cap was set reaches it, the campaign is
-- paused through the normal append-only listing_bid_events path (so ranking and replay see it like any other pause).
CREATE TABLE IF NOT EXISTS campaign_caps (
  listing_id        TEXT PRIMARY KEY,
  advertiser_id     TEXT NOT NULL REFERENCES advertisers(advertiser_id),
  spend_cap_atomic  BIGINT NOT NULL CHECK (spend_cap_atomic > 0),
  since_seq         BIGINT NOT NULL,
  set_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  reached_at        TIMESTAMPTZ);
