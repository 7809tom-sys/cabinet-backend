-- 0313 Multi-Unit Builder — part 6 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_finish_batches (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  finishColorCode VARCHAR(32) NULL,
  finishName VARCHAR(128) NULL,
  finishHex VARCHAR(16) NULL,
  doorStyleId INT NULL,
  countertopProductId VARCHAR(64) NULL,
  countertopProductName VARCHAR(256) NULL,
  countertopProductCode VARCHAR(64) NULL,
  notes TEXT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_finish_batches_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
