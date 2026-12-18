-- 0313 Multi-Unit Builder — part 12 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_samples (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  partnerId INT NULL,
  round INT NOT NULL DEFAULT 1,
  status ENUM('in_production','shipped','approved','rejected') NOT NULL DEFAULT 'in_production',
  doorStyleId INT NULL,
  finishType ENUM('paint','stain') NOT NULL DEFAULT 'paint',
  finishColorCode VARCHAR(32) NULL,
  finishColorName VARCHAR(128) NULL,
  factoryFinishName VARCHAR(160) NULL,
  trackingNumber VARCHAR(160) NULL,
  carrier VARCHAR(80) NULL,
  requestedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  shippedAt TIMESTAMP NULL,
  deliveredAt TIMESTAMP NULL,
  approvedAt TIMESTAMP NULL,
  rejectedAt TIMESTAMP NULL,
  rejectionReason TEXT NULL,
  dueAt TIMESTAMP NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_samples_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
