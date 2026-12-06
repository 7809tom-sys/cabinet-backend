-- Abandoned-cart reminders. File number 0309. 0308 is the highest sibling at
-- the time of writing; bump at merge if a sibling takes 0309.
--
-- Paste ONE LINE at a time in the TiDB Cloud SQL editor: every statement is on
-- a single line by design, and every table is cabinet_dealz.<table>. No
-- IF NOT EXISTS anywhere, because TiDB Cloud rejects it on CREATE TABLE in some
-- regions.
--
-- Not applied by the application, and never run by CI. Tom runs it by hand.
-- Until it is run, the reminder job logs one warning and does nothing, and the
-- shopper's cart keeps working exactly as before.
--
-- Safe to re-run, but not silent: on a second run CREATE TABLE answers
-- "Table ... already exists" and the settings INSERT answers "Duplicate entry".
-- THAT ERROR IS SAFE: the object already exists. Skip that line and paste the next.
--
-- What this adds:
--
--   cart_reminder_settings        one row (id = 1). enabled starts OFF and
--                                 testMode starts ON, so nothing reaches a
--                                 shopper until Tom turns both switches.
--   cart_reminder_store_settings  one row per affiliate store that chose. No
--                                 row means that store's reminders are off.
--   cart_reminder_carts           the latest cart of each signed-in shopper in
--                                 each store, saved by the site while they shop.
--   cart_reminder_sends           every reminder attempt, test or real. The
--                                 daily cap counts the sent rows.
--   cart_reminder_suppressions    addresses that unsubscribed. Never emailed.

-- 1. Settings.
CREATE TABLE cabinet_dealz.cart_reminder_settings (id INT NOT NULL, enabled TINYINT(1) NOT NULL DEFAULT 0, testMode TINYINT(1) NOT NULL DEFAULT 1, dailyCap INT NOT NULL DEFAULT 25, updatedByUserId INT NULL, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO cabinet_dealz.cart_reminder_settings (id, enabled, testMode, dailyCap) VALUES (1, 0, 1, 25);

-- 2. Per-store switch.
CREATE TABLE cabinet_dealz.cart_reminder_store_settings (affiliateId INT NOT NULL, enabled TINYINT(1) NOT NULL DEFAULT 0, updatedByUserId INT NULL, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (affiliateId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Saved carts.
CREATE TABLE cabinet_dealz.cart_reminder_carts (id INT NOT NULL AUTO_INCREMENT, userId INT NOT NULL, scopeKey VARCHAR(40) NOT NULL, affiliateId INT NULL, email VARCHAR(320) NOT NULL, items JSON NOT NULL, itemsHash VARCHAR(64) NOT NULL, itemCount INT NOT NULL DEFAULT 0, lastActivityAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, status ENUM('open','reminded','skipped','cleared') NOT NULL DEFAULT 'open', statusReason VARCHAR(160) NULL, remindedAt TIMESTAMP NULL DEFAULT NULL, unsubscribeToken VARCHAR(64) NOT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY cart_reminder_carts_user_scope_uq (userId, scopeKey), UNIQUE KEY cart_reminder_carts_token_uq (unsubscribeToken), KEY cart_reminder_carts_due_idx (status, lastActivityAt)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Send log.
CREATE TABLE cabinet_dealz.cart_reminder_sends (id INT NOT NULL AUTO_INCREMENT, cartId INT NOT NULL, userId INT NOT NULL, affiliateId INT NULL, shopperEmail VARCHAR(320) NOT NULL, toEmail VARCHAR(320) NOT NULL, testMode TINYINT(1) NOT NULL, status ENUM('sent','failed') NOT NULL, error VARCHAR(1000) NULL, transport VARCHAR(32) NULL, fromAddress VARCHAR(320) NULL, providerMessageId VARCHAR(256) NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY cart_reminder_sends_created_idx (createdAt, status)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Unsubscribes.
CREATE TABLE cabinet_dealz.cart_reminder_suppressions (id INT NOT NULL AUTO_INCREMENT, email VARCHAR(320) NOT NULL, reason ENUM('unsubscribe','bounce','manual') NOT NULL, source VARCHAR(128) NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY cart_reminder_suppressions_email_uq (email)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
