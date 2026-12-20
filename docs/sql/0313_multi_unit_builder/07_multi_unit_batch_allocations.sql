-- 0313 Multi-Unit Builder — part 7 of 14
-- Run this file in the TiDB Cloud SQL editor, then continue with the next numbered file.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_batch_allocations (
  id INT NOT NULL AUTO_INCREMENT,
  batchId INT NOT NULL,
  floorPlanId INT NOT NULL,
  units INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_batch_allocations_batch_idx (batchId),
  UNIQUE KEY multi_unit_batch_allocations_batch_plan_uq (batchId, floorPlanId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
