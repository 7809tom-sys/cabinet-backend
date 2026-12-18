-- 0313 Multi-Unit Builder — part 13 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_custom_requests (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  userId INT NOT NULL,
  description TEXT NOT NULL,
  status ENUM('open','followed_up','closed') NOT NULL DEFAULT 'open',
  crmActivityId INT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_custom_requests_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
