-- 0313 Multi-Unit Builder — part 5 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_room_items (
  id INT NOT NULL AUTO_INCREMENT,
  roomId INT NOT NULL,
  floorPlanId INT NOT NULL,
  masterCode VARCHAR(64) NOT NULL,
  description TEXT NULL,
  quantity INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_room_items_room_idx (roomId),
  KEY multi_unit_room_items_plan_idx (floorPlanId),
  UNIQUE KEY multi_unit_room_items_room_code_uq (roomId, masterCode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
