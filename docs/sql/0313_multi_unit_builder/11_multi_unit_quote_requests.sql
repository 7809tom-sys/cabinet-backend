-- 0313 Multi-Unit Builder — part 11 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_quote_requests (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  partnerId INT NOT NULL,
  kind ENUM('factory','countertop','hardware','pelican') NOT NULL,
  status ENUM('draft','sent','responded','accepted','declined','cancelled') NOT NULL DEFAULT 'draft',
  sentAt TIMESTAMP NULL,
  respondedAt TIMESTAMP NULL,
  quotedAmount DECIMAL(14,2) NULL,
  quoteCurrency VARCHAR(8) NOT NULL DEFAULT 'USD',
  factoryMessage TEXT NULL,
  payload JSON NULL,
  emailStatus VARCHAR(16) NULL,
  emailError VARCHAR(512) NULL,
  createdByUserId INT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_quote_requests_project_idx (projectId),
  KEY multi_unit_quote_requests_partner_idx (partnerId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
