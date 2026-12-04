-- 0013_rename_to_agent: rename the former product word to "agent" in tables, columns, indexes,
-- constraints and enum-like values, keeping all data. 4 December 2026, Europe/London.
--
-- Runs BEFORE schema.sql (db.ts PRE_SCHEMA): the idempotent schema files now use the agent names,
-- so the renamed columns must exist before they run. Every step is guarded, so on a fresh database
-- (no tables yet) this is a no-op and the schema files create the new names directly.
--
-- Hash-bound data is not rewritten: request/response canonicals and hashes, signed harvest tokens,
-- proof artefacts and the ToS v1 body/sha256 stay byte-identical, so replay of old requests and
-- proofs still matches. ToS v1 is relabelled kind 'agent' (body and hash unchanged); ensureTos()
-- then adds v2 with the agent wording, so new payment nonces bind v2.
--
-- Like 0012, the former word is assembled at run time (o = 'b' || 'ot') so this file does not spell it.
DO $$
DECLARE
  o  TEXT := 'b' || 'ot';
  r  RECORD;
BEGIN
  -- 1. tables
  FOR r IN SELECT * FROM (VALUES (o || '_owner_wallets', 'agent_owner_wallets'), (o || '_appeals', 'agent_appeals'),
                                 (o || '_api_keys', 'agent_api_keys')) AS t(old, new) LOOP
    IF to_regclass(r.old) IS NOT NULL AND to_regclass(r.new) IS NULL THEN
      EXECUTE format('ALTER TABLE %I RENAME TO %I', r.old, r.new);
    END IF;
  END LOOP;

  -- 2. columns
  FOR r IN SELECT * FROM (VALUES
      ('requests', o || '_id', 'agent_id'), ('api_log', o || '_id', 'agent_id'), ('agent_appeals', o || '_id', 'agent_id'),
      ('harvest_tokens', o || '_wallet', 'agent_wallet'), ('publishers', o || '_wallet', 'agent_wallet'),
      ('clicks', o || '_wallet', 'agent_wallet'), ('incentive_ledger', o || '_wallet', 'agent_wallet'),
      ('proofs', o || '_wallet', 'agent_wallet'), ('agent_api_keys', o || '_wallet', 'agent_wallet'),
      ('click_strikes', o || '_wallet', 'agent_wallet')) AS t(tbl, old, new) LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = r.tbl AND column_name = r.old)
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = r.tbl AND column_name = r.new) THEN
      EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', r.tbl, r.old, r.new);
    END IF;
  END LOOP;

  -- 3. constraint, index and sequence names containing the former word as a _-separated token
  FOR r IN SELECT c.conrelid::regclass AS tbl, c.conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
           WHERE n.nspname = current_schema() AND c.conname ~ ('(^|_)' || o || '(_|$)') LOOP
    EXECUTE format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I', r.tbl, r.conname, regexp_replace(r.conname, '(^|_)' || o || '(_|$)', '\1agent\2', 'g'));
  END LOOP;
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = current_schema() AND c.relkind IN ('i', 'S') AND c.relname ~ ('(^|_)' || o || '(_|$)') LOOP
    EXECUTE format(CASE WHEN r.relkind = 'S' THEN 'ALTER SEQUENCE %I RENAME TO %I' ELSE 'ALTER INDEX %I RENAME TO %I' END,
                   r.relname, regexp_replace(r.relname, '(^|_)' || o || '(_|$)', '\1agent\2', 'g'));
  END LOOP;

  -- 4. enum-like values (CHECK constraints rewritten to the new value lists)
  IF to_regclass('bans') IS NOT NULL THEN
    ALTER TABLE bans DROP CONSTRAINT IF EXISTS bans_kind_check;
    UPDATE bans SET kind = 'agent' WHERE kind = o;
    ALTER TABLE bans ADD CONSTRAINT bans_kind_check CHECK (kind IN ('agent','wallet','ip'));
  END IF;
  IF to_regclass('clicks') IS NOT NULL THEN
    ALTER TABLE clicks DROP CONSTRAINT IF EXISTS clicks_class_check;
    UPDATE clicks SET class = 'automated' WHERE class = o;
    UPDATE clicks SET reasons = array_replace(reasons, o || '_rate_review', 'agent_rate_review') WHERE (o || '_rate_review') = ANY (reasons);
    ALTER TABLE clicks ADD CONSTRAINT clicks_class_check
      CHECK (class IN ('paid_candidate','unpaid_duplicate','unpaid_expired','automated','preview','self','tracked'));
  END IF;
  IF to_regclass('harvest_tokens') IS NOT NULL THEN   -- the signed token text itself is not touched
    ALTER TABLE harvest_tokens DROP CONSTRAINT IF EXISTS harvest_tokens_channel_check;
    UPDATE harvest_tokens SET channel = 'agent' WHERE channel = o;
    ALTER TABLE harvest_tokens ADD CONSTRAINT harvest_tokens_channel_check CHECK (channel IN ('chat','web','x','onchain','agent'));
  END IF;
  IF to_regclass('proofs') IS NOT NULL THEN
    ALTER TABLE proofs DROP CONSTRAINT IF EXISTS proofs_channel_check;
    UPDATE proofs SET channel = 'agent' WHERE channel = o;
    ALTER TABLE proofs ADD CONSTRAINT proofs_channel_check CHECK (channel IN ('web','x','onchain','agent','chat'));
  END IF;
  IF to_regclass('publishers') IS NOT NULL THEN
    ALTER TABLE publishers DROP CONSTRAINT IF EXISTS publishers_kind_check;
    UPDATE publishers SET kind = 'agent' WHERE kind = o;
    ALTER TABLE publishers ADD CONSTRAINT publishers_kind_check CHECK (kind IN ('domain','x','evm','agent'));
  END IF;
  IF to_regclass('portal_sessions') IS NOT NULL THEN
    UPDATE portal_sessions SET roles = array_replace(roles, o || '_owner', 'agent_owner') WHERE (o || '_owner') = ANY (roles);
  END IF;

  -- 5. Terms of Service: relabel the API-consumer kind; v1 body and sha256 stay byte-identical (bound into
  --    old payment nonces). ensureTos() then publishes v2 from the current template (tos.ts).
  IF to_regclass('tos_versions') IS NOT NULL THEN   -- nested IF: PL/pgSQL plans the whole AND, even a missing table
    IF NOT EXISTS (SELECT 1 FROM tos_versions WHERE kind = 'agent') THEN
      UPDATE tos_versions SET kind = 'agent' WHERE kind = o;
    END IF;
  END IF;
END $$;
