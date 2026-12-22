-- ============================================================================
-- WhatsApp Inbound Messages (webhook) Migration
-- ============================================================================
-- Run in the Supabase SQL Editor after whatsapp_migration.sql and
-- reliability_migration_2026_10.sql. Safe to run more than once.
--
-- Stores messages customers send to your WhatsApp number, received through
-- POST /api/webhooks/whatsapp. Rows are written only by the server (service
-- role); users can read the rows for their own phone number.
-- ============================================================================

CREATE TABLE IF NOT EXISTS whatsapp_inbound_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Owner, resolved from whatsapp_configs.phone_number_id; NULL for the
  -- system-default number or a number not saved by exactly one user
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,          -- your business number that received it
  wamid TEXT NOT NULL,                    -- Meta message id (unique; webhooks are retried)
  from_phone TEXT NOT NULL,               -- sender, E.164 digits
  contact_name TEXT,                      -- sender's WhatsApp profile name
  message_type TEXT NOT NULL,             -- text, image, button, interactive, reaction, ...
  text_body TEXT,                         -- text / caption / button title / emoji
  media_id TEXT,                          -- Meta media id (download via Graph API)
  context_wamid TEXT,                     -- message this one replies or reacts to
  payload JSONB NOT NULL,                 -- full message object from Meta
  received_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_inbound_messages_wamid_key
  ON whatsapp_inbound_messages (wamid);
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbound_user_received
  ON whatsapp_inbound_messages (user_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbound_from_phone
  ON whatsapp_inbound_messages (from_phone);

ALTER TABLE whatsapp_inbound_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own inbound whatsapp messages" ON whatsapp_inbound_messages;
CREATE POLICY "Users read own inbound whatsapp messages"
  ON whatsapp_inbound_messages FOR SELECT USING (auth.uid() = user_id);
