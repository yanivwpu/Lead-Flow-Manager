CREATE TABLE IF NOT EXISTS rge_network_external_referrals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sender_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 sender_name text NOT NULL, recipient_name text NOT NULL, recipient_email text NOT NULL,
 description text NOT NULL, proposed_percent numeric(5,2) CHECK (proposed_percent BETWEEN 0 AND 100),
 locale text NOT NULL CHECK (locale IN ('en','es','he')),
 token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
 delivery_status text NOT NULL DEFAULT 'sending' CHECK (delivery_status IN ('sending','sent','failed','unknown')),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
 created_at timestamptz NOT NULL DEFAULT now(), responded_at timestamptz, sender_seen_at timestamptz
);
CREATE INDEX IF NOT EXISTS rge_network_external_sender_idx ON rge_network_external_referrals(sender_id,created_at DESC);
