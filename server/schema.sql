PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, passwordHash TEXT NOT NULL,
  stripeCustomerId TEXT UNIQUE, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), refreshTokenHash TEXT UNIQUE NOT NULL,
  deviceName TEXT NOT NULL, expiresAt INTEGER NOT NULL, revokedAt INTEGER
);
CREATE TABLE IF NOT EXISTS relay_tokens(
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), keyPrefix TEXT NOT NULL,
  keyHash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, lastUsedAt INTEGER, revokedAt INTEGER
);
CREATE TABLE IF NOT EXISTS wallets(
  userId TEXT PRIMARY KEY REFERENCES users(id),
  prepaidBalance INTEGER NOT NULL DEFAULT 0 CHECK(prepaidBalance>=0),
  subscriptionBalance INTEGER NOT NULL DEFAULT 0 CHECK(subscriptionBalance>=0)
);
CREATE TABLE IF NOT EXISTS token_ledger(
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id),
  bucket TEXT NOT NULL CHECK (bucket IN ('prepaid','subscription')), delta INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('prepaid_purchase','sub_grant','sub_bonus','sub_rollover','usage','refund')),
  referenceId TEXT NOT NULL, createdAt INTEGER NOT NULL, UNIQUE(bucket,reason,referenceId)
);
CREATE TRIGGER IF NOT EXISTS ledger_update BEFORE UPDATE ON token_ledger BEGIN SELECT RAISE(ABORT,'Ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_delete BEFORE DELETE ON token_ledger BEGIN SELECT RAISE(ABORT,'Ledger is append-only'); END;
CREATE TABLE IF NOT EXISTS subscriptions(
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id),
  stripeSubscriptionId TEXT NOT NULL UNIQUE, planId TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','past_due','canceled','incomplete')),
  currentPeriodStart INTEGER NOT NULL, currentPeriodEnd INTEGER NOT NULL,
  cancelAtPeriodEnd INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS processed_stripe_events(eventId TEXT PRIMARY KEY, processedAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS checkouts(
  id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), priceId TEXT NOT NULL,
  planId TEXT NOT NULL, bonus INTEGER NOT NULL, fulfilledAt INTEGER, claimedAt INTEGER, expiresAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_user ON sessions(userId);
CREATE INDEX IF NOT EXISTS relay_user ON relay_tokens(userId,revokedAt);
CREATE INDEX IF NOT EXISTS subscriptions_user ON subscriptions(userId,status);
CREATE INDEX IF NOT EXISTS checkout_user ON checkouts(userId,expiresAt);
PRAGMA user_version=1;
COMMIT;
