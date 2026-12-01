-- Pelican bottom grids: name the grid exactly like the sink model it fits.
--
-- Tom, Nov 30 2026: "the name of the matching Bottom Grid is the exact same as
-- the sink model #" — the grid and its sink share the model number, so the grid
-- row carries the model as its NAME. That is what lets the grid be sold as an
-- add-on: the shopper sees PL-FC2418SB against PL-FC2418SB, not prose.
--
-- The seed names them "<MODEL> Bottom Grid"; this strips that suffix only, so
-- the pelicanCode, slug, prices, category and images are untouched.
--
-- Reversible without a backup: the old name is CONCAT(name, ' Bottom Grid').
--
-- Run it as one paste: the USE line makes the target database explicit, so the
-- editor's current database selection cannot send the UPDATE somewhere else.

USE cabinet_dealz;

-- 1) Preview exactly what will change.
SELECT `pelicanCode`, `name` AS `currentName`,
       TRIM(LEFT(`name`, CHAR_LENGTH(`name`) - 12)) AS `newName`
FROM `pelican_products`
WHERE LOWER(`name`) LIKE '% bottom grid'
ORDER BY `pelicanCode`;

-- 2) Apply. " Bottom Grid" is 12 characters including the leading space.
UPDATE `pelican_products`
SET `name` = TRIM(LEFT(`name`, CHAR_LENGTH(`name`) - 12))
WHERE LOWER(`name`) LIKE '% bottom grid';

-- 3) Verify: no grid row may still carry the suffix, and every grid name should
--    now match the head of its own pelicanCode.
SELECT COUNT(*) AS `gridsStillNamedBottomGrid`
FROM `pelican_products`
WHERE LOWER(`name`) LIKE '% bottom grid';

SELECT `pelicanCode`, `name`
FROM `pelican_products`
WHERE `pelicanCode` LIKE '%Bottom Grid%' OR `name` = `pelicanCode`
ORDER BY `pelicanCode`
LIMIT 20;
