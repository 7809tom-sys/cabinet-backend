-- TiDB SQL editor version. Numbered 0299. Run after 0298.
-- Paste the block on its own. One statement per block.
--
-- What it does: adds ONE new table, order_closures, for orders closed WITHOUT
-- payment (abandoned, written off, cancelled by hand). It records why, who, and
-- when.
--
-- Why a new table and not a column: order_requests is read with select(), which
-- expands to every schema column, so adding a column there breaks every order
-- query until the migration runs. A new table cannot affect an existing query.
--
-- The order itself still carries status = 'cancelled'. This table is the audit
-- trail, and closedAt is set by the database.
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS cabinet_dealz.order_closures (
  id INT NOT NULL AUTO_INCREMENT,
  orderRequestId INT NOT NULL,
  requestNumber VARCHAR(64) NOT NULL,
  reason TEXT NOT NULL,
  closedBy VARCHAR(256) NULL,
  closedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY order_closures_order_uq (orderRequestId)
);

-- Read-only check: expect 1 row.
SELECT TABLE_NAME FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'cabinet_dealz' AND TABLE_NAME = 'order_closures';
