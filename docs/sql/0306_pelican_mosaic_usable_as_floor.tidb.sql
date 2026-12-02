-- Mosaic floor use on Pelican products. By-hand TiDB SQL. NOT RUN.
-- Numbered 0306. 0301-0305 are taken or reserved (0301 cost backfill,
-- 0303 sink measurements).
-- Paste each numbered block on its own in the TiDB SQL editor.
-- One statement per block. Do not paste this into an automatic migration.
-- The table is cabinet_dealz.pelican_products. Safe to re-run: IF NOT EXISTS,
-- and the UPDATE only fills rows that are still NULL.
--
-- pelican.adminList, pelican.byCategory, and pelican.bySlug select every
-- pelican_products column. Run this file BEFORE deploying the backend that
-- adds usableAsFloor. Last time a backend merge landed before its ALTER, the
-- live catalog broke. The matching backend rewrites a missing column to NULL
-- so those reads can survive, but the Floor use toggle cannot save until
-- this file has been run.
-- Nothing here changes category, subCategory, markup, or prices.
-- The 12 codes are the mosaics whose description says Wall & Floor.

-- 1
ALTER TABLE cabinet_dealz.pelican_products ADD COLUMN IF NOT EXISTS usableAsFloor TINYINT NULL;

-- 2
UPDATE cabinet_dealz.pelican_products
SET usableAsFloor = 1
WHERE category = 'Tile & Mosaic'
  AND description LIKE '%Wall & Floor%'
  AND pelicanCode IN (
    'Carbon Hex',
    'Carrara Subway',
    'Greenline Square',
    'Moonstone Hex',
    'Noir Block',
    'Palace Arch',
    'Pure Botanica',
    'Sailors Knot',
    'Stonewave Gray',
    'Taupe Vail',
    'Thassos Subway',
    'Winter Harbor'
  )
  AND usableAsFloor IS NULL;

-- 3
COMMIT;

-- 4
-- Read-only check. Expect usableAsFloor = 1 on those 12, and no other
-- Tile & Mosaic row flipped on. descriptionSaysFloor is 1 when the phrase
-- is present, so a miss (code listed, phrase missing, flag still NULL) shows up.
SELECT pelicanCode, category, subCategory, usableAsFloor,
       CASE WHEN description LIKE '%Wall & Floor%' THEN 1 ELSE 0 END AS descriptionSaysFloor
FROM cabinet_dealz.pelican_products
WHERE category = 'Tile & Mosaic'
  AND (
    pelicanCode IN (
      'Carbon Hex',
      'Carrara Subway',
      'Greenline Square',
      'Moonstone Hex',
      'Noir Block',
      'Palace Arch',
      'Pure Botanica',
      'Sailors Knot',
      'Stonewave Gray',
      'Taupe Vail',
      'Thassos Subway',
      'Winter Harbor'
    )
    OR description LIKE '%Wall & Floor%'
    OR usableAsFloor = 1
  )
ORDER BY pelicanCode;

-- 5
SELECT 'COMMITTED';
