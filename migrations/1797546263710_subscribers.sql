-- Up Migration
-- Mailing-list subscribers (#79). The email itself is PII (stored
-- encrypted, like order emails); email_hash is a sha256 of the
-- lowercased address so a repeat sign-up dedupes without decrypting.
CREATE TABLE IF NOT EXISTS subscribers (
  id         TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL UNIQUE,
  email      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Down Migration
DROP TABLE IF EXISTS subscribers;
