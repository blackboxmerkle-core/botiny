-- Email accounts for the portal (sign-up with email + password, verified by an emailed link). Additive: wallet (SIWE) sign-in is
-- unchanged. A signed-in email account is the session principal 'email:<account_id>' in portal_sessions.address (never a 0x
-- address, so wallet-scoped queries simply match nothing for it). An email account can own one self-serve advertiser.
CREATE TABLE IF NOT EXISTS portal_accounts (
  account_id        TEXT PRIMARY KEY,                       -- acc_<16 hex>
  email             TEXT NOT NULL,                          -- as typed (trimmed)
  email_norm        TEXT NOT NULL UNIQUE,                   -- lowercase; the login key
  password_hash     TEXT NOT NULL,                          -- scrypt$N$r$p$salt$hash (node:crypto); the password is never stored
  email_verified_at TIMESTAMPTZ,                            -- NULL until the emailed link is used; sign-in refused until then
  advertiser_id     TEXT UNIQUE REFERENCES advertisers(advertiser_id),
  signup_ip_hash    TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- Single-use emailed tokens (verify / password reset). Only sha256(token) is stored.
CREATE TABLE IF NOT EXISTS portal_email_tokens (
  token_hash  TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES portal_accounts(account_id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  pending_password_hash TEXT);                            -- verify links: the scrypt hash chosen in the sign-up that sent this link
ALTER TABLE portal_email_tokens ADD COLUMN IF NOT EXISTS pending_password_hash TEXT;   -- (idempotent for databases that ran an earlier draft of this file)
CREATE INDEX IF NOT EXISTS portal_email_tokens_acc ON portal_email_tokens(account_id, purpose);
-- Advertiser ToS acceptance by an email account: a recorded click-through (no wallet to sign with). Wallet acceptances keep
-- requiring wallet + signature; email acceptances require account_id. Prepaying later still binds the ToS into the x402
-- payment nonce, signed by whichever wallet pays.
ALTER TABLE advertiser_tos_acceptances ALTER COLUMN wallet DROP NOT NULL;
ALTER TABLE advertiser_tos_acceptances ALTER COLUMN signature DROP NOT NULL;
ALTER TABLE advertiser_tos_acceptances ADD COLUMN IF NOT EXISTS method TEXT NOT NULL DEFAULT 'wallet_signature';
ALTER TABLE advertiser_tos_acceptances ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES portal_accounts(account_id);
ALTER TABLE advertiser_tos_acceptances ADD COLUMN IF NOT EXISTS ip_hash TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='advertiser_tos_acc_method_ck') THEN
    ALTER TABLE advertiser_tos_acceptances ADD CONSTRAINT advertiser_tos_acc_method_ck CHECK (
      (method='wallet_signature' AND wallet IS NOT NULL AND signature IS NOT NULL) OR (method='email_clickwrap' AND account_id IS NOT NULL));
  END IF;
END $$;
