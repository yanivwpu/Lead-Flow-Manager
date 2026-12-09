-- Additive foundation. No workspace or sending path is enabled by this migration.
CREATE TABLE IF NOT EXISTS marketing_workspace_activations (
  workspace_user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT false,
  suspended boolean NOT NULL DEFAULT false,
  sender_snapshot jsonb,
  compliance_version text,
  accepted_at timestamptz,
  monthly_limit integer CHECK (monthly_limit > 0),
  CHECK (NOT enabled OR (sender_snapshot IS NOT NULL AND compliance_version IS NOT NULL AND accepted_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS marketing_activation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor text NOT NULL,
  action text NOT NULL CHECK (action IN ('enable', 'disable', 'suspend', 'restore', 'set_monthly_limit')),
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marketing_activation_events_workspace_idx
  ON marketing_activation_events (workspace_user_id, id DESC);

CREATE TABLE IF NOT EXISTS marketing_recipient_evidence (
  workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id varchar NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  email_normalized text NOT NULL,
  source_reference text NOT NULL CHECK (length(trim(source_reference)) BETWEEN 1 AND 500),
  consent_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (workspace_user_id, contact_id, email_normalized)
);

-- Recipient identity survives contact deletion, so reimports cannot reset first-touch history.
CREATE TABLE IF NOT EXISTS marketing_delivery_attempts (
  id uuid PRIMARY KEY,
  workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mailbox_id varchar NOT NULL,
  contact_id varchar NOT NULL,
  email_normalized text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'accepted', 'rejected', 'ambiguous')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS marketing_delivery_first_touch_email_idx
  ON marketing_delivery_attempts (workspace_user_id, email_normalized) WHERE status <> 'rejected';
CREATE UNIQUE INDEX IF NOT EXISTS marketing_delivery_first_touch_contact_idx
  ON marketing_delivery_attempts (workspace_user_id, contact_id) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS marketing_delivery_usage_idx
  ON marketing_delivery_attempts (workspace_user_id, created_at) WHERE status <> 'rejected';
