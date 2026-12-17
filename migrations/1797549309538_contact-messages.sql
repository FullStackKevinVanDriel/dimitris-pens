-- Up Migration
-- Contact form messages (#77). Name, email and message are customer PII:
-- stored encrypted with the same AES-256-GCM scheme as orders
-- (server/crypto.js), decrypted only for the admin view.
CREATE TABLE IF NOT EXISTS contact_messages (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_messages(created_at DESC);

-- Down Migration
DROP TABLE IF EXISTS contact_messages;
