-- Design labor sheets. File number 0317. 0313 is the highest written; 0314 and
-- 0316 are reserved for plans already agreed (countertop activity log, store
-- creation), so this skips to 0317. Bump at merge if a sibling takes it.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom and Rich, Dec 2026): every saved design gets the contractor's
-- 30-row labor input sheet (the Kitchen Cost Sheet rows). The contractor types
-- his own quantities and rates; every edit is dated by the database and kept
-- as history. The contractor who owns the sheet and admin see it; the store's
-- affiliate sees dollar totals only; the homeowner never sees it.
--
-- What this adds. Three NEW tables; nothing existing is changed or deleted:
--   design_labor_sheets          one row per saved design (designId is unique).
--                                contractorUserId NULL = unowned, admin-only,
--                                until a contractor is assigned. status 'open'
--                                recounts with the current sheet size;
--                                'approved' keeps the sheet size it was
--                                approved with (approvedSheetSqFt).
--                                planBacksplashSqFt = the designer's backsplash
--                                area, shown as a one-tap suggestion for the
--                                "Sheet Rock, Mud and Tape" row.
--   design_labor_sheet_entries   append-only history. One row per value typed
--                                (or accepted from a suggestion or saved rate).
--                                The current value of a field is its newest
--                                row. Rows are never updated or deleted.
--                                rowKey = the exact sheet row name.
--                                field 'areaSqFt' = square feet entered on an
--                                area row (drywall); the server counts sheets.
--   contractor_labor_settings    per contractor: drywall sheet size in sq ft,
--                                default 32.00 (4 ft x 8 ft).
-- No CabinetDealz cost or margin columns. Values are the contractor's.
--
-- Before this is run, the site keeps working: designs save exactly as today,
-- and the labor sheet shows "not available yet". The server checks the tables
-- exist and never lets a missing table block or fail a design save.
--
-- Safe to run twice: every CREATE is IF NOT EXISTS; the checks only read.

-- 1. Check: which of the three tables already exist (expect none the first time).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('design_labor_sheets', 'design_labor_sheet_entries', 'contractor_labor_settings');

-- 2. Create the sheet table: one sheet per saved design.
CREATE TABLE IF NOT EXISTS cabinet_dealz.design_labor_sheets (
  id INT NOT NULL AUTO_INCREMENT,
  designId INT NOT NULL,
  affiliateId INT NULL,
  contractorUserId INT NULL,
  status ENUM('open', 'approved') NOT NULL DEFAULT 'open',
  approvedAt TIMESTAMP NULL DEFAULT NULL,
  approvedSheetSqFt DECIMAL(6,2) NULL DEFAULT NULL,
  planBacksplashSqFt DECIMAL(8,1) NULL DEFAULT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY design_labor_sheets_design_uq (designId),
  KEY design_labor_sheets_affiliate_idx (affiliateId),
  KEY design_labor_sheets_contractor_idx (contractorUserId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Create the append-only edit history.
CREATE TABLE IF NOT EXISTS cabinet_dealz.design_labor_sheet_entries (
  id BIGINT NOT NULL AUTO_INCREMENT,
  sheetId INT NOT NULL,
  rowKey VARCHAR(64) NOT NULL,
  field ENUM('materialQuantity', 'materialUnitCost', 'laborQuantity', 'laborUnitCost', 'areaSqFt') NOT NULL,
  value DECIMAL(12,2) NOT NULL,
  source ENUM('typed', 'plan_suggestion', 'saved_rate') NOT NULL DEFAULT 'typed',
  enteredByUserId INT NOT NULL,
  enteredAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY design_labor_sheet_entries_current_idx (sheetId, rowKey, field, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Create the per-contractor settings (drywall sheet size, default 32 sq ft).
CREATE TABLE IF NOT EXISTS cabinet_dealz.contractor_labor_settings (
  contractorUserId INT NOT NULL,
  drywallSheetSqFt DECIMAL(6,2) NOT NULL DEFAULT 32.00,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (contractorUserId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Verify: all three tables exist (expect 3 rows).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('design_labor_sheets', 'design_labor_sheet_entries', 'contractor_labor_settings');

-- 6. Verify: the new tables are empty the first time (expect 0, 0, 0).
SELECT (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheets) AS sheets, (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheet_entries) AS entries, (SELECT COUNT(*) FROM cabinet_dealz.contractor_labor_settings) AS settings;

-- 7.
COMMIT;

-- 8.
SELECT 'COMMITTED';
