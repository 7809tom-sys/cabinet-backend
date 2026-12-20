-- 0313 Multi-Unit Builder — part 1 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_partners (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(200) NOT NULL,
  partnerType ENUM('factory','countertop_fabricator','hardware_supplier','pelican','other') NOT NULL DEFAULT 'factory',
  legalName VARCHAR(256) NULL,
  contactName VARCHAR(200) NULL,
  contactEmail VARCHAR(320) NULL,
  phone VARCHAR(64) NULL,
  country VARCHAR(64) NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  isLiveForQuotes TINYINT(1) NOT NULL DEFAULT 0,
  commissionRateBps INT NULL,
  minimumContainerLoads INT NOT NULL DEFAULT 1,
  flatPackCabinetsPerContainer INT NULL DEFAULT 700,
  assembledCabinetsPerContainer INT NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_partners_type_idx (partnerType, isActive, isLiveForQuotes)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
