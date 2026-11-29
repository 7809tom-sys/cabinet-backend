-- TiDB SQL editor version. Numbered 0298. Run after 0297.
-- Paste each numbered block on its own. One statement per block.
-- Every table is cabinet_dealz.<table>.
--
-- What it does: makes the verified mobile number readable to sales staff, and
-- pins when the three free designs start.
--
--   designer_access.phoneE164             the proven number itself (the API still
--                                         returns only the last four digits)
--   designer_access.freeAllowanceStartedAt when the free three began; set on the
--                                         first verification and never moved
--   crm_deals.verifiedPhone               the proven number, beside contactPhone
--                                         which is the HOMEOWNER's number
--   crm_deals.verifiedPhoneAt             when that number was proven
--
-- Add-only. No existing column is changed or dropped. Safe to run twice: these
-- statements are guarded by the information_schema checks in blocks 1 and 3.

-- 1. Add the two designer_access columns if they are missing.
SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.designer_access ADD COLUMN phoneE164 VARCHAR(32) NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'designer_access'
    AND COLUMN_NAME = 'phoneE164'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.designer_access ADD COLUMN freeAllowanceStartedAt TIMESTAMP NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'designer_access'
    AND COLUMN_NAME = 'freeAllowanceStartedAt'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Add the two crm_deals columns if they are missing.
SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.crm_deals ADD COLUMN verifiedPhone VARCHAR(32) NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'crm_deals'
    AND COLUMN_NAME = 'verifiedPhone'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.crm_deals ADD COLUMN verifiedPhoneAt TIMESTAMP NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'crm_deals'
    AND COLUMN_NAME = 'verifiedPhoneAt'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Read-only check: expect 4 rows.
SELECT TABLE_NAME, COLUMN_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'cabinet_dealz'
  AND (
    (TABLE_NAME = 'designer_access' AND COLUMN_NAME IN ('phoneE164','freeAllowanceStartedAt'))
    OR (TABLE_NAME = 'crm_deals' AND COLUMN_NAME IN ('verifiedPhone','verifiedPhoneAt'))
  )
ORDER BY TABLE_NAME, COLUMN_NAME;
