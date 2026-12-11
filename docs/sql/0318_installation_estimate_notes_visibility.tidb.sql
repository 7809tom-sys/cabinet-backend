-- Installation estimate notes: private by default. File number 0318.
-- 0317 is the latest run; 0314 and 0316 stay reserved for agreed plans.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Not applied by the app and never run by CI. Tom runs it by hand.
--
-- Why (Tom, Dec 2026): a contractor's note on an installation estimate reaches
-- the homeowner ONLY after the contractor turns on "Viewable to customer".
-- Default off. He can flip it any time.
--
-- What this adds. ONE new column on an existing table; nothing else changes,
-- nothing is deleted or updated:
--   affiliate_installation_estimates.notesCustomerVisibleAt  TIMESTAMP NULL
--     NULL     = the note is private (the default, and every existing note)
--     a date   = viewable to the customer since that date, set by the
--                database clock when the contractor turns the switch on;
--                turning it off sets it back to NULL.
-- Existing notes need no change: they start NULL, so they are private.
--
-- Before this is run: the homeowner document already sends no notes at all
-- (fix/installation-doc-no-markup), and the switch does not appear.
--
-- Safe to run twice: step 2 uses ADD COLUMN IF NOT EXISTS (TiDB), so a second
-- run adds nothing. Steps 1, 3 and 4 only read.

-- 1. Check: does the column exist yet? (expect 0 rows the first time)
SELECT column_name FROM information_schema.columns WHERE table_schema = 'cabinet_dealz' AND table_name = 'affiliate_installation_estimates' AND column_name = 'notesCustomerVisibleAt';

-- 2. Add the column only if it is missing. Default NULL = private.
ALTER TABLE cabinet_dealz.affiliate_installation_estimates ADD COLUMN IF NOT EXISTS notesCustomerVisibleAt TIMESTAMP NULL DEFAULT NULL;

-- 3. Verify: the column exists, nullable, default NULL (expect 1 row: YES, NULL).
SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'cabinet_dealz' AND table_name = 'affiliate_installation_estimates' AND column_name = 'notesCustomerVisibleAt';

-- 4. Verify: no note is viewable yet (expect 0).
SELECT COUNT(*) AS viewable_notes FROM cabinet_dealz.affiliate_installation_estimates WHERE notesCustomerVisibleAt IS NOT NULL;

-- 5.
COMMIT;

-- 6.
SELECT 'COMMITTED';
