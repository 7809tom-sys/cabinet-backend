-- Staff-entered Pelican sink measurements. By-hand TiDB SQL. NOT RUN.
-- Numbered 0303. 0301 is the cost backfill and 0302 is the fixture subcategory file.
-- Paste each numbered block on its own in the TiDB SQL editor.
-- One statement per block. Do not paste this into an automatic migration.
-- The table is cabinet_dealz.pelican_products. Safe to re-run: IF NOT EXISTS.
--
-- These columns are the Designer's measurement override. A saved row is merged
-- over the hardcoded profile in client/src/lib/pelicanFixtureProfiles.ts.
-- pelican.adminList, pelican.byCategory, pelican.bySlug, and the Designer
-- evidence audit select every pelican_products column, so those queries error
-- until this file has been run. Do not deploy the matching backend change first.
-- Nothing here changes markup, prices, or which products exist.

-- 1
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS exteriorWidthIn DECIMAL(8,3) NULL;

-- 2
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS exteriorDepthIn DECIMAL(8,3) NULL;

-- 3
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS exteriorHeightIn DECIMAL(8,3) NULL;

-- 4
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS minimumCabinetWidthIn DECIMAL(8,3) NULL;

-- 5
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowlCount TINYINT NULL;

-- 6
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowlWidthIn DECIMAL(8,3) NULL;

-- 7
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowlDepthIn DECIMAL(8,3) NULL;

-- 8
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowlHeightIn DECIMAL(8,3) NULL;

-- 9
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowl2WidthIn DECIMAL(8,3) NULL;

-- 10
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowl2DepthIn DECIMAL(8,3) NULL;

-- 11
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS bowl2HeightIn DECIMAL(8,3) NULL;

-- 12
COMMIT;

-- 13
SELECT 'COMMITTED';
