-- 0313 Multi-Unit Builder — part 3 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_floor_plans (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  roomType VARCHAR(48) NOT NULL DEFAULT 'Kitchen',
  unitCount INT NOT NULL DEFAULT 0,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_floor_plans_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
