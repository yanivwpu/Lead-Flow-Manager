export const WHATSAPP_ACCOUNT_HEALTH_SCHEMA = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_account_health jsonb;
CREATE TABLE IF NOT EXISTS whatsapp_health_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  UNIQUE (user_id, changed_at, kind)
);
ALTER TABLE whatsapp_health_notifications ADD COLUMN IF NOT EXISTS first_attempt_at timestamptz;
ALTER TABLE whatsapp_health_notifications ADD COLUMN IF NOT EXISTS verified_evidence boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS whatsapp_health_notifications_pending_idx
  ON whatsapp_health_notifications (next_attempt_at) WHERE status = 'pending';
`;
