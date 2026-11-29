-- TiDB SQL editor version. Numbered 0297. Run after 0296.
-- Paste each numbered block on its own. One statement per block.
-- Every table is cabinet_dealz.<table>.
--
-- What it does: adds TWO tables for the designer access gate Tom asked for on
-- Nov 29, 2026:
--   designer_access            phone verification state + design balance per user
--   designer_access_purchases  one row per paid $9.99 five-design pack
--
-- Plans (shared/designerAccessPlans.ts):
--   design_pack_5                $9.99      one-time    5 designs
--   designer_unlimited_monthly   $169/month  recurring   unlimited
--   designer_unlimited_yearly    $1,499/year recurring   unlimited
-- Free allowance before paying: 3 designs.
--
-- Add-only. No existing table, column, or price is changed. The yearly designer
-- tiers ($1,199 / $1,599) and the affiliate membership ($169/month or
-- $1,195/year) are untouched. Until this file is run, every read answers
-- "no access yet" and paid events are logged and skipped rather than failing
-- the Stripe webhook.
-- CREATE TABLE IF NOT EXISTS is safe to run twice. Block 3 is a read-only check.

-- 1. One row per user: verification state and design balance.
CREATE TABLE IF NOT EXISTS cabinet_dealz.designer_access (
  id INT NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  phoneHash VARCHAR(64) NULL,
  phoneLast4 VARCHAR(4) NULL,
  phoneVerifiedAt TIMESTAMP NULL,
  freeDesignsUsed INT NOT NULL DEFAULT 0,
  designCredits INT NOT NULL DEFAULT 0,
  unlimitedUntil TIMESTAMP NULL,
  planId VARCHAR(64) NULL,
  stripeCustomerId VARCHAR(255) NULL,
  stripeSubscriptionId VARCHAR(255) NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY designer_access_user_uq (userId),
  UNIQUE KEY designer_access_subscription_uq (stripeSubscriptionId)
);

-- 2. One row per paid one-time pack. The unique session id makes a retried
--    webhook a no-op instead of granting the five designs twice.
CREATE TABLE IF NOT EXISTS cabinet_dealz.designer_access_purchases (
  id INT NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  planId VARCHAR(64) NOT NULL,
  designsAdded INT NOT NULL,
  amountCents INT NOT NULL,
  stripeCheckoutSessionId VARCHAR(255) NOT NULL,
  stripePaymentIntentId VARCHAR(255) NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY designer_access_purchases_session_uq (stripeCheckoutSessionId),
  KEY designer_access_purchases_user_idx (userId)
);

-- 3. Read-only check.
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'cabinet_dealz'
  AND TABLE_NAME IN ('designer_access','designer_access_purchases');
