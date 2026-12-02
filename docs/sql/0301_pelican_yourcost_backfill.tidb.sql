-- Backfill pelican_products.yourCost from listPrice when cost was never stored.
--
-- yourCost is the landed cost in dollars. Catalog sell already uses a positive
-- yourCost, and otherwise a positive listPrice, so copying the list into an
-- empty cost does not change the sell price. A positive yourCost is left alone.
--
-- Do not run this from the app. Paste it in TiDB by hand.
--
-- Run it as one paste: the USE line makes the target database explicit, so the
-- editor's current database selection cannot send the UPDATE somewhere else.

USE cabinet_dealz;

-- 1) Preview the rows that will be filled.
SELECT `id`, `pelicanCode`, `listPrice`, `yourCost`
FROM `pelican_products`
WHERE `listPrice` > 0 AND (`yourCost` IS NULL OR `yourCost` <= 0)
ORDER BY `id`;

-- 2) Copy list into empty cost. Positive costs stay as they are.
UPDATE `pelican_products`
SET `yourCost` = `listPrice`
WHERE `listPrice` > 0 AND (`yourCost` IS NULL OR `yourCost` <= 0);

-- 3) Check: no positive list price should still have an empty cost.
SELECT COUNT(*) AS `rowsStillMissingCost`
FROM `pelican_products`
WHERE `listPrice` > 0 AND (`yourCost` IS NULL OR `yourCost` <= 0);
