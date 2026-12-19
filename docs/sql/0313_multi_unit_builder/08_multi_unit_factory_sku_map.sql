-- 0313 Multi-Unit Builder — part 8 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_sku_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  masterCode VARCHAR(64) NOT NULL,
  factorySku VARCHAR(64) NOT NULL,
  factoryDescription VARCHAR(256) NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_sku_map_partner_idx (partnerId),
  UNIQUE KEY multi_unit_factory_sku_map_partner_code_uq (partnerId, masterCode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
