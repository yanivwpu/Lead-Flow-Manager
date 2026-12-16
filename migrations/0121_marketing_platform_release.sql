-- This migration initializes the persistent production sending hold.
CREATE TABLE IF NOT EXISTS marketing_platform_release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  sending_enabled boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO marketing_platform_release (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS marketing_platform_release_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sending_enabled boolean NOT NULL,
  actor text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
