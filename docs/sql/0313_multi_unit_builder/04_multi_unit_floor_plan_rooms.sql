-- 0313 Multi-Unit Builder — part 4 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_floor_plan_rooms (
  id INT NOT NULL AUTO_INCREMENT,
  floorPlanId INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  roomType VARCHAR(48) NOT NULL,
  kitchenDesignId INT NULL,
  designSnapshot JSON NULL,
  takeoff JSON NULL,
  designSavedAt TIMESTAMP NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_floor_plan_rooms_plan_idx (floorPlanId),
  KEY multi_unit_floor_plan_rooms_design_idx (kitchenDesignId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
