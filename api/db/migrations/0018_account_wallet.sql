-- BE-17: email-only sign-in. Each email account stores ONE wallet, proven by an EIP-4361 (SIWE) signature from that wallet with the
-- resource botiny:account:<account_id>. The dashboard reads data for this stored wallet (not for whatever wallet the browser has
-- connected). The wallet is never changed silently: a different wallet is refused until an explicit replace flow exists.
-- Additive only: wallet-only (SIWE) sessions, advertiser_wallets and agent_owner_wallets rows are kept untouched.
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS wallet TEXT;
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS wallet_linked_at TIMESTAMPTZ;
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS wallet_link_message TEXT;      -- the signed SIWE message (proof of control)
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS wallet_link_signature TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS portal_accounts_wallet_uq ON portal_accounts(wallet) WHERE wallet IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_accounts_wallet_ck') THEN
    ALTER TABLE portal_accounts ADD CONSTRAINT portal_accounts_wallet_ck CHECK (wallet IS NULL OR wallet ~ '^0x[0-9a-f]{40}$');
  END IF;
END $$;
