-- Apply before enabling checkout consent capture. No positive consent is created here.
-- Store only a tenant-scoped digest, never a phone, message or provider credential.
CREATE TABLE IF NOT EXISTS ecommerce_recovery_stops (
  account_id varchar(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop varchar(255) NOT NULL,
  recipient_hmac char(64) NOT NULL,
  stopped_at timestamptz NOT NULL,
  PRIMARY KEY (account_id,shop,recipient_hmac)
);
CREATE INDEX IF NOT EXISTS ecommerce_recovery_stops_expiry
  ON ecommerce_recovery_stops(account_id,shop,stopped_at);
