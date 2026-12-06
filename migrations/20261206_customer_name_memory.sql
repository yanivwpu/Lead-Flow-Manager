ALTER TABLE contacts ADD COLUMN IF NOT EXISTS customer_name_memory jsonb NOT NULL DEFAULT '{}'::jsonb;
