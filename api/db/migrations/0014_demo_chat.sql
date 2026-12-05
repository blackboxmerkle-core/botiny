-- Botiny demo chat app (/demo): anonymous sessions, an event log for the operator dashboard, and live-editable settings.
-- No raw IPs are stored: ip_hash / visitor_hash are salted SHA-256 (DEMO_HASH_SALT, else a per-install random salt row).
CREATE TABLE IF NOT EXISTS demo_settings (
  id         INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  settings   JSONB NOT NULL,
  salt       TEXT NOT NULL DEFAULT md5(random()::text || clock_timestamp()::text),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT);
CREATE TABLE IF NOT EXISTS demo_sessions (
  session_id   TEXT PRIMARY KEY,
  visitor_hash TEXT NOT NULL,
  ip_hash      TEXT NOT NULL,
  ua           TEXT,
  model        TEXT,
  messages     INT NOT NULL DEFAULT 0,
  payments     INT NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS demo_sessions_seen ON demo_sessions(last_seen);
CREATE INDEX IF NOT EXISTS demo_sessions_ip ON demo_sessions(ip_hash, created_at);
CREATE TABLE IF NOT EXISTS demo_events (
  id            BIGSERIAL PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  session_id    TEXT,
  ip_hash       TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('visit','message','llm_call','botiny_call','limit','error','admin')),
  model         TEXT,
  request_id    TEXT,
  amount_atomic BIGINT,
  detail        JSONB NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS demo_events_at ON demo_events(at);
CREATE INDEX IF NOT EXISTS demo_events_session ON demo_events(session_id, at);
CREATE INDEX IF NOT EXISTS demo_events_kind_at ON demo_events(kind, at);
