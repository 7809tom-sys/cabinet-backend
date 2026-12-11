-- Design labor sheets and CRM contractor assignment. File number 0317. 0313
-- is the highest written; 0314 and 0316 are reserved for plans already agreed
-- (countertop activity log, store creation), so this skips to 0317. Bump at
-- merge if a sibling takes it.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom and Rich, Dec 2026): every saved design gets the contractor's
-- 30-row labor input sheet (the Kitchen Cost Sheet rows). The contractor types
-- his own quantities and rates; every edit is dated by the database and kept.
-- The sheet's contractor and admin see it; the store's affiliate sees dollar
-- totals only; the homeowner never sees it. A contractor is assigned on the
-- CRM card; every assignment is dated. Approved numbers freeze; later changes
-- become a new dated version.
--
-- What this adds. Five NEW tables; nothing existing is changed or deleted:
--   design_labor_sheets             one row per saved design (designId is
--                                   unique). contractorUserId NULL = unowned,
--                                   admin-only, until a contractor is assigned.
--                                   planBacksplashSqFt = the designer's
--                                   backsplash area, shown as a one-tap
--                                   suggestion on "Sheet Rock, Mud and Tape".
--   design_labor_sheet_entries      append-only history: one row per value
--                                   typed or accepted. The current value of a
--                                   field is its newest row. Never updated or
--                                   deleted. rowKey = the exact sheet row name.
--                                   field 'areaSqFt' = square feet entered on
--                                   the drywall row; the server counts sheets.
--   design_labor_sheet_approvals    one row per approved VERSION of a sheet:
--                                   by the contractor's Approve button, or
--                                   when an installation estimate built from
--                                   the sheet is accepted, whichever comes
--                                   first (the unique key stops a second
--                                   approval of the same version). Holds the
--                                   frozen values, totals and sheet size.
--                                   Edits after it form the next version.
--   design_labor_sheet_estimates    which installation estimate was built from
--                                   which sheet, and up to which edit.
--   crm_deal_contractor_assignments append-only, dated history of who is the
--                                   contractor on a CRM card. The newest row
--                                   is current. The server allows an affiliate
--                                   to assign only contractors linked to that
--                                   store, and only while none is assigned;
--                                   admin can assign anyone at any time.
--   contractor_labor_settings       per contractor: drywall sheet size in
--                                   sq ft, default 32.00 (4 ft x 8 ft).
-- No CabinetDealz cost or margin columns. Values are the contractor's.
--
-- Before this is run, the site keeps working: designs save exactly as today,
-- the CRM card shows no Assign contractor control, and the labor sheet says
-- "not available yet". The server checks the tables exist and never lets a
-- missing table block or fail a design save.
--
-- Safe to run twice: every CREATE is IF NOT EXISTS; the checks only read.

-- 1. Check: which of the six tables already exist (expect none the first time).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('design_labor_sheets', 'design_labor_sheet_entries', 'design_labor_sheet_approvals', 'design_labor_sheet_estimates', 'crm_deal_contractor_assignments', 'contractor_labor_settings');

-- 2. Create the sheet table: one sheet per saved design.
CREATE TABLE IF NOT EXISTS cabinet_dealz.design_labor_sheets (
  id INT NOT NULL AUTO_INCREMENT,
  designId INT NOT NULL,
  affiliateId INT NULL,
  contractorUserId INT NULL,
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

-- 4. Create the approved versions (frozen numbers).
CREATE TABLE IF NOT EXISTS cabinet_dealz.design_labor_sheet_approvals (
  id INT NOT NULL AUTO_INCREMENT,
  sheetId INT NOT NULL,
  version INT NOT NULL,
  approvedVia ENUM('contractor_button', 'estimate_accepted') NOT NULL,
  approvedByUserId INT NULL,
  installationEstimateId INT NULL,
  throughEntryId BIGINT NOT NULL,
  drywallSheetSqFt DECIMAL(6,2) NOT NULL,
  snapshotJson JSON NOT NULL,
  approvedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY design_labor_sheet_approvals_version_uq (sheetId, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Create the link from an installation estimate to the sheet it was built from.
CREATE TABLE IF NOT EXISTS cabinet_dealz.design_labor_sheet_estimates (
  installationEstimateId INT NOT NULL,
  sheetId INT NOT NULL,
  builtThroughEntryId BIGINT NOT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (installationEstimateId),
  KEY design_labor_sheet_estimates_sheet_idx (sheetId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. Create the dated contractor-assignment history for CRM cards.
CREATE TABLE IF NOT EXISTS cabinet_dealz.crm_deal_contractor_assignments (
  id INT NOT NULL AUTO_INCREMENT,
  dealId INT NOT NULL,
  contractorUserId INT NOT NULL,
  assignedByUserId INT NOT NULL,
  assignedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY crm_deal_contractor_assignments_deal_idx (dealId, id),
  KEY crm_deal_contractor_assignments_contractor_idx (contractorUserId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 7. Create the per-contractor settings (drywall sheet size, default 32 sq ft).
CREATE TABLE IF NOT EXISTS cabinet_dealz.contractor_labor_settings (
  contractorUserId INT NOT NULL,
  drywallSheetSqFt DECIMAL(6,2) NOT NULL DEFAULT 32.00,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (contractorUserId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 8. Verify: all six tables exist (expect 6 rows).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('design_labor_sheets', 'design_labor_sheet_entries', 'design_labor_sheet_approvals', 'design_labor_sheet_estimates', 'crm_deal_contractor_assignments', 'contractor_labor_settings');

-- 9. Verify: the new tables are empty the first time (expect all 0).
SELECT (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheets) AS sheets, (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheet_entries) AS entries, (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheet_approvals) AS approvals, (SELECT COUNT(*) FROM cabinet_dealz.design_labor_sheet_estimates) AS estimate_links, (SELECT COUNT(*) FROM cabinet_dealz.crm_deal_contractor_assignments) AS assignments, (SELECT COUNT(*) FROM cabinet_dealz.contractor_labor_settings) AS settings;

-- 10.
COMMIT;

-- 11.
SELECT 'COMMITTED';
