-- 0313 Multi-Unit Builder — part 9 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_finish_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  finishType ENUM('paint','stain') NOT NULL DEFAULT 'paint',
  finishColorCode VARCHAR(32) NOT NULL,
  finishColorName VARCHAR(128) NULL,
  doorStyleId INT NULL,
  factoryFinishCode VARCHAR(64) NULL,
  factoryFinishName VARCHAR(160) NOT NULL,
  approvalStatus ENUM('draft','approved','rejected') NOT NULL DEFAULT 'draft',
  approvedByUserId INT NULL,
  approvedAt TIMESTAMP NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_finish_map_partner_idx (partnerId),
  KEY multi_unit_factory_finish_map_partner_finish_idx (partnerId, finishType, finishColorCode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
