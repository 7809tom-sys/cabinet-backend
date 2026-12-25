-- Flip My Kitchen — Phase 2 (file 0322; 0321 is the highest sibling at the
-- time of writing — bump at merge if another migration takes 0322).
--
-- Run this whole file once in the TiDB Cloud SQL editor. It is not applied by
-- the application. Adds the AI wall-detection result and the editable detected
-- items. No existing rows are changed.
--
-- The original photo-derived dimensions (aiLeftIn, aiWidthIn, aiHeightIn,
-- aiBottomIn) sit next to the live customer-corrected dimensions so accuracy
-- can be reviewed honestly after tape measurements are confirmed.

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_wall_detections (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  wallId INT NOT NULL,
  photoId INT NULL,
  status ENUM('complete','failed') NOT NULL,
  tapeLengthIn DECIMAL(8,3) NULL,
  ceilingHeightIn DECIMAL(8,3) NULL,
  ceilingConfidence DECIMAL(5,4) NULL,
  ceilingSource ENUM('customer','ai','default') NOT NULL DEFAULT 'default',
  wallConfidence DECIMAL(5,4) NULL,
  wallQuad JSON NULL,
  notes JSON NULL,
  model VARCHAR(80) NULL,
  promptVersion VARCHAR(80) NULL,
  error TEXT NULL,
  lastAttemptAt TIMESTAMP NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY flip_wall_detections_wall_uq (wallId),
  KEY flip_wall_detections_project_idx (projectId, wallId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_detected_items (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  wallId INT NOT NULL,
  detectionId INT NOT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  kind ENUM('base_cabinet','wall_cabinet','tall_cabinet','base_filler','wall_filler','end_panel','door_opening','window','sink','range','refrigerator','dishwasher','hood','microwave','unknown') NOT NULL,
  label VARCHAR(160) NOT NULL,
  leftIn DECIMAL(8,3) NULL,
  widthIn DECIMAL(8,3) NULL,
  heightIn DECIMAL(8,3) NULL,
  bottomIn DECIMAL(8,3) NULL,
  aiLeftIn DECIMAL(8,3) NULL,
  aiWidthIn DECIMAL(8,3) NULL,
  aiHeightIn DECIMAL(8,3) NULL,
  aiBottomIn DECIMAL(8,3) NULL,
  confidence DECIMAL(5,4) NOT NULL,
  source ENUM('ai','customer') NOT NULL DEFAULT 'ai',
  needsInput TINYINT(1) NOT NULL DEFAULT 0,
  needsInputReason VARCHAR(500) NULL,
  tapeConfirmed TINYINT(1) NOT NULL DEFAULT 0,
  fronts JSON NULL,
  notes TEXT NULL,
  bbox JSON NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY flip_detected_items_project_idx (projectId, wallId),
  KEY flip_detected_items_wall_idx (wallId),
  KEY flip_detected_items_detection_idx (detectionId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
