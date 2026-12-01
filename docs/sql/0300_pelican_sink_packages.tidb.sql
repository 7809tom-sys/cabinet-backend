-- Pelican sink + bottom grid add-on packages.
--
-- One row per package: the exact sink catalog row and the bottom grid that
-- carries its model. The price is deliberately NOT a column here. It is derived
-- on every read as the sum of each member's own sell price:
--
--   sell = cost x (1 + pelican_category_markups.markupBps / 10000)
--   package sell = sink sell + grid sell
--
-- so a cost or markup change can never leave a stale package price behind.
--
-- Membership is discovered from the shipped naming rule (the grid's name is the
-- sink model it fits; shared grids name every model with slashes) and written by
-- Admin -> Products & Catalog -> Pelican Sink Packages -> Rebuild packages.
-- Nothing is seeded here: run the admin rebuild after deploying the code, or
-- insert rows manually with the same shape.
--
-- Run as one paste; USE makes the target database explicit.

USE cabinet_dealz;

-- 1) Create the table. Safe to re-run.
CREATE TABLE IF NOT EXISTS `cabinet_dealz`.`pelican_sink_packages` (
  `id` INT NOT NULL AUTO_INCREMENT,
  -- Exact sink catalog name, e.g. "PL-VS3018 16g" (one package per sink SKU).
  `sinkCode` VARCHAR(255) NOT NULL,
  `sinkProductId` INT NOT NULL,
  -- Exact grid catalog code, e.g. "PL-VS3018 Bottom Grid".
  `gridCode` VARCHAR(255) NOT NULL,
  `gridProductId` INT NOT NULL,
  -- Admin switch. A rebuild never overwrites it.
  `isActive` TINYINT(1) NOT NULL DEFAULT 1,
  `updatedByOpenId` VARCHAR(64) NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `pelican_sink_packages_sinkCode_uidx` (`sinkCode`),
  KEY `pelican_sink_packages_grid_idx` (`gridProductId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2) Verify the shape.
SHOW COLUMNS FROM `cabinet_dealz`.`pelican_sink_packages`;

-- 3) Verify the admin rebuild has not created a package with a missing member.
--    Expect 0 rows: every package points at two real, active pelican products.
SELECT p.`sinkCode`, p.`gridCode`, s.`id` AS `sinkId`, g.`id` AS `gridId`
FROM `cabinet_dealz`.`pelican_sink_packages` p
LEFT JOIN `cabinet_dealz`.`pelican_products` s ON s.`id` = p.`sinkProductId`
LEFT JOIN `cabinet_dealz`.`pelican_products` g ON g.`id` = p.`gridProductId`
WHERE s.`id` IS NULL OR g.`id` IS NULL
   OR s.`isActive` = 0 OR g.`isActive` = 0;
