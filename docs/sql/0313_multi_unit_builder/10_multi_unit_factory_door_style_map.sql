-- 0313 Multi-Unit Builder — part 10 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_door_style_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  doorStyleId INT NOT NULL,
  factoryDoorStyleCode VARCHAR(64) NULL,
  factoryDoorStyleName VARCHAR(160) NOT NULL,
  approvalStatus ENUM('draft','approved','rejected') NOT NULL DEFAULT 'draft',
  approvedByUserId INT NULL,
  approvedAt TIMESTAMP NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_door_style_map_partner_idx (partnerId),
  UNIQUE KEY multi_unit_factory_door_style_map_partner_style_uq (partnerId, doorStyleId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
