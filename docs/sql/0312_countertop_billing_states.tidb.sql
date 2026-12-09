-- Countertop billing by delivery state. File number 0312. 0311 is the highest
-- on main at the time of writing; bump at merge if a sibling takes 0312.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom, Dec 9 2026): by default, in every state including Florida, the
-- countertop is a separate quote. It is not billed with the order until its
-- price and shipping are confirmed. An admin can tick a state on the Shipping
-- tab ("Bill the countertop automatically with the order") to bill it with the
-- order instead. Every state starts unticked.
--
-- What this adds. Two NEW tables; nothing existing is changed or deleted:
--   countertop_billing_states  one row per state an admin has ticked or
--                              unticked. No row means unticked.
--   order_countertop_billing   per order with a countertop: billed with the
--                              order, pending confirmation, or paid separately,
--                              and the amounts held back.
-- New tables rather than a column on order_requests, because order reads use
-- select(), which would break every order query until this file is run.
--
-- Before this is run, the site keeps working: every state reads as unticked,
-- every countertop is pending (left out of the order payment), and the admin
-- checkboxes say this file has to be run first.
--
-- Safe to re-run, but not silent: a second run answers "Table ... already
-- exists" on blocks 2 and 3. THAT ERROR IS SAFE: skip that block.

-- 1. Read-only: confirm neither table exists yet. Expect zero rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('countertop_billing_states', 'order_countertop_billing');

-- 2. The admin's per-state ticks. Nothing is inserted, so every state starts unticked.
CREATE TABLE cabinet_dealz.countertop_billing_states (stateCode VARCHAR(2) NOT NULL, autoBill TINYINT(1) NOT NULL DEFAULT 0, updatedByUserId INT NULL, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (stateCode)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Per-order countertop billing record.
CREATE TABLE cabinet_dealz.order_countertop_billing (orderRequestId INT NOT NULL, status ENUM('billed','pending','paid') NOT NULL, stateCode VARCHAR(2) NULL, merchandiseCents INT NOT NULL DEFAULT 0, discountCents INT NOT NULL DEFAULT 0, shippingCents INT NOT NULL DEFAULT 0, taxCents INT NOT NULL DEFAULT 0, slabCount INT NOT NULL DEFAULT 0, stripeSessionId VARCHAR(255) NULL, paidAt TIMESTAMP NULL DEFAULT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (orderRequestId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Read-only: confirm both tables now exist. Expect two rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('countertop_billing_states', 'order_countertop_billing');

-- 5. Read-only: no state is ticked. Expect 0.
SELECT COUNT(*) AS tickedStates FROM cabinet_dealz.countertop_billing_states WHERE autoBill = 1;

-- 6.
COMMIT;

-- 7.
SELECT 'COMMITTED';
