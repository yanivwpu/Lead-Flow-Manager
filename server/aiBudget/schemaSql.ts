export const AI_COST_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS ai_cost_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision bigint NOT NULL DEFAULT 0
);
ALTER TABLE ai_cost_control ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;
INSERT INTO ai_cost_control (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_cost_attempts (
  id uuid PRIMARY KEY,
  workspace_id text,
  conversation_id text,
  feature text NOT NULL,
  model text NOT NULL,
  mode text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved','settled','uncertain','blocked')),
  reason text,
  request_key text,
  input_tokens int,
  output_tokens int,
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0),
  actual_microusd bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_cost_attempts_time ON ai_cost_attempts(created_at);
CREATE INDEX IF NOT EXISTS ai_cost_attempts_workspace_time ON ai_cost_attempts(workspace_id,created_at);
CREATE INDEX IF NOT EXISTS ai_cost_attempts_request ON ai_cost_attempts(request_key, created_at) WHERE request_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS ai_cost_control_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL,
  reason text NOT NULL,
  settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
