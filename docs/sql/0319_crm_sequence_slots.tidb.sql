-- TiDB SQL editor version. Numbered 0308. Run after 0286.
-- Paste each numbered block on its own. One statement per block.
-- Every table is cabinet_dealz.<table>.
--
-- What it does: adds the shop/fabricator email sequence (Email 1, Email 2,
-- Email 3) beside the existing outreach tables. crm_deals is NOT changed.
-- City, website, brands and rating are stored here when someone sets them;
-- until then the app reads them out of the deal's title, location and notes.
-- Nothing is sent by this file. Outreach stays on whatever switch it is on.
-- Block 6 only rewrites the default sender name when it is still the old
-- personal default. Block 7 is read-only.
--
-- Do not run this against production from an agent. An admin pastes it in
-- the TiDB editor when they are ready.
--
-- Every block uses IF NOT EXISTS / INSERT IGNORE, so it is safe to run twice.

-- 1. Phone line, demo link, and the send-cadence experiment. One row, id = 1.
--    The experiment starts OFF. The line and the demo link start empty.
CREATE TABLE IF NOT EXISTS cabinet_dealz.outreach_sequence_settings (
  id INT NOT NULL,
  cabinetdealzLine VARCHAR(64) NULL,
  demoLink VARCHAR(512) NULL,
  cadenceEnabled TINYINT(1) NOT NULL DEFAULT 0,
  cadenceDailyCap INT NOT NULL DEFAULT 30,
  lockDay VARCHAR(10) NULL,
  lockSegment ENUM('A','B','C') NULL,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
);

-- 2. One row per contact: spacing and the merge-field overrides.
CREATE TABLE IF NOT EXISTS cabinet_dealz.outreach_sequence_contacts (
  dealId INT NOT NULL,
  spacingBusinessDays INT NOT NULL DEFAULT 5,
  contactPaused TINYINT(1) NOT NULL DEFAULT 0,
  contactFirstName VARCHAR(128) NULL,
  shopName VARCHAR(256) NULL,
  contactCity VARCHAR(128) NULL,
  contactWebsite VARCHAR(512) NULL,
  contactBrands VARCHAR(512) NULL,
  contactRating VARCHAR(32) NULL,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (dealId)
);

-- 3. Three slots per contact. status sending is the in-flight claim so a
--    second tick cannot send the same slot. sortOn keeps queue order when a
--    weekend or the daily cap moves scheduledOn forward.
CREATE TABLE IF NOT EXISTS cabinet_dealz.outreach_sequence_slots (
  id INT NOT NULL AUTO_INCREMENT,
  dealId INT NOT NULL,
  stepIndex TINYINT NOT NULL,
  status ENUM('unscheduled','queued','sending','sent','paused','stopped_reply') NOT NULL DEFAULT 'unscheduled',
  scheduledOn VARCHAR(10) NULL,
  sortOn VARCHAR(10) NULL,
  dateManual TINYINT(1) NOT NULL DEFAULT 0,
  stopReason VARCHAR(32) NULL,
  sentAt TIMESTAMP NULL DEFAULT NULL,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY outreach_sequence_slots_deal_step (dealId, stepIndex),
  KEY outreach_sequence_slots_due (status, scheduledOn)
);

-- 4. How many sequence emails each segment actually sent on a calendar day.
CREATE TABLE IF NOT EXISTS cabinet_dealz.outreach_cadence_log (
  day VARCHAR(10) NOT NULL,
  segment ENUM('A','B','C') NOT NULL,
  sentCount INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, segment)
);

-- 5. The settings row. INSERT IGNORE never overwrites a row that exists.
INSERT IGNORE INTO cabinet_dealz.outreach_sequence_settings (id, cabinetdealzLine, demoLink, cadenceEnabled, cadenceDailyCap)
VALUES (1, NULL, NULL, 0, 30);

-- 6. Automated mail uses the Cabinetdealz display name. Only the untouched
--    personal default is rewritten.
UPDATE cabinet_dealz.outreach_settings
SET senderName = 'Cabinetdealz'
WHERE id = 1 AND senderName IN ('Tom at CabinetDealz', 'Tom at Cabinetdealz');

-- 7. Read-only check.
SELECT
  (SELECT COUNT(*) FROM information_schema.tables
     WHERE table_schema = 'cabinet_dealz'
       AND table_name IN ('outreach_sequence_settings','outreach_sequence_contacts','outreach_sequence_slots','outreach_cadence_log')) AS tablesPresent,
  (SELECT cadenceEnabled FROM cabinet_dealz.outreach_sequence_settings WHERE id = 1) AS cadenceEnabled,
  (SELECT cadenceDailyCap FROM cabinet_dealz.outreach_sequence_settings WHERE id = 1) AS cadenceDailyCap;
-- Expected: tablesPresent = 4, cadenceEnabled = 0, cadenceDailyCap = 30.
