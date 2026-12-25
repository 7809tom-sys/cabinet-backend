-- Flip My Kitchen — Phase 1 (file 0314; 0313 is the highest sibling at the time
-- of writing — bump at merge if a sibling takes 0314).
--
-- Run this whole file once in the TiDB Cloud SQL editor. It is not applied by
-- the application. Both feature switches start Off. No rows are seeded into
-- flip_feature_settings: the server's absent-row read is Off/Off, and the first
-- owner save creates the single settings row.
--
-- Photos are stored only as private storage keys. The bytes live in the
-- private-files bucket under flip-my-kitchen/ and are served only through a
-- short-lived signed URL after an ownership check.

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_feature_settings (
  id INT NOT NULL AUTO_INCREMENT,
  featureState ENUM('off','test','on') NOT NULL DEFAULT 'off',
  refaceState ENUM('off','test','on') NOT NULL DEFAULT 'off',
  updatedByUserId INT NULL,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_testers (
  id INT NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  email VARCHAR(320) NOT NULL,
  addedByUserId INT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY flip_testers_user_uq (userId),
  KEY flip_testers_email_idx (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_projects (
  id INT NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  affiliateId INT NULL,
  name VARCHAR(160) NOT NULL,
  status ENUM('draft','ready','design_created') NOT NULL DEFAULT 'draft',
  isTest TINYINT(1) NOT NULL DEFAULT 0,
  designId INT NULL,
  ceilingHeightIn DECIMAL(8,3) NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY flip_projects_user_idx (userId, updatedAt),
  KEY flip_projects_design_idx (designId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_walls (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  label VARCHAR(120) NOT NULL,
  kind ENUM('back','right','front','left','other') NOT NULL DEFAULT 'other',
  lengthIn DECIMAL(8,3) NULL,
  tapeConfirmed TINYINT(1) NOT NULL DEFAULT 0,
  tapeConfirmedByUserId INT NULL,
  tapeConfirmedAt TIMESTAMP NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY flip_walls_project_idx (projectId, sortOrder)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_photos (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  wallId INT NULL,
  kind ENUM('wall','wide','corner') NOT NULL DEFAULT 'wall',
  storageKey VARCHAR(512) NOT NULL,
  mimeType VARCHAR(64) NOT NULL DEFAULT 'image/jpeg',
  sizeBytes INT NOT NULL,
  width INT NOT NULL,
  height INT NOT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY flip_photos_project_idx (projectId, createdAt),
  KEY flip_photos_wall_idx (wallId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Every existing design is a live/non-test design. New Flip My Kitchen plans
-- created in Test carry isTest = 1 and are filtered out of sales reporting.
ALTER TABLE cabinet_dealz.kitchen_designs
  ADD COLUMN isTest TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN flipProjectId INT NULL;

-- The column must exist before TiDB can index it. Keep this in a separate
-- statement from the ADD COLUMN above.
ALTER TABLE cabinet_dealz.kitchen_designs
  ADD INDEX flip_project_idx (flipProjectId);
