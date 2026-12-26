-- ============================================================================
-- Auto Leads: leads received from sales.bulkflow.in, emailed automatically
-- ============================================================================
-- Run in the Supabase SQL Editor AFTER all earlier migrations and BEFORE
-- deploying the code that uses it. Only adds tables. Safe to re-run.
-- ============================================================================

BEGIN;

-- One row per business (e.g. "MaMo TechnoLabs"): its email text and limits
CREATE TABLE IF NOT EXISTS lead_automations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business       TEXT NOT NULL,
  enabled        BOOLEAN NOT NULL DEFAULT FALSE,
  from_name      TEXT NOT NULL DEFAULT '',
  postal_address TEXT NOT NULL DEFAULT '',
  subject        TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL DEFAULT '',
  daily_limit    INTEGER NOT NULL DEFAULT 30 CHECK (daily_limit BETWEEN 1 AND 200),
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, business)
);

CREATE TABLE IF NOT EXISTS auto_leads (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business     TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  email        TEXT NOT NULL CHECK (email = lower(btrim(email))),
  name         TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  company      TEXT NOT NULL,
  industry     TEXT NOT NULL,
  country      TEXT NOT NULL DEFAULT '',
  phone        TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  website      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'new'
               CHECK (status IN ('new', 'queued', 'sent', 'failed', 'unsubscribed')),
  campaign_id  UUID REFERENCES campaigns(id) ON DELETE SET NULL,
  queued_at    TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, email)          -- one person is never emailed twice
);
CREATE INDEX IF NOT EXISTS idx_auto_leads_user_status ON auto_leads (user_id, business, status, created_at);
CREATE INDEX IF NOT EXISTS idx_auto_leads_queued ON auto_leads (user_id, business, queued_at);
CREATE INDEX IF NOT EXISTS idx_auto_leads_external ON auto_leads (user_id, external_id);

-- Addresses that opted out. Checked before every campaign email of this user.
CREATE TABLE IF NOT EXISTS email_unsubscribes (
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email      TEXT NOT NULL CHECK (email = lower(btrim(email))),
  source     TEXT NOT NULL DEFAULT 'link',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, email)
);

-- The server uses the service role. No policies: the browser cannot reach these tables directly.
ALTER TABLE lead_automations ENABLE ROW LEVEL SECURITY;
ALTER TABLE auto_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_unsubscribes ENABLE ROW LEVEL SECURITY;

COMMIT;
