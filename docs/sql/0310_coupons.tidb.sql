-- Admin-issued checkout coupons.
-- File number 0310. 0309 is the highest sibling at the time of writing; bump at
-- merge if a sibling takes 0310.
--
-- RUN THE THREE STATEMENTS IN THIS ORDER:
--   STEP 1  CREATE TABLE cabinet_dealz.coupons
--   STEP 2  ALTER TABLE ... ADD COLUMN couponCode
--   STEP 3  INSERT the WELCOME10 seed row
--
-- If STEP 3 is run first, TiDB answers:
--   Table 'cabinet_dealz.coupons' doesn't exist
-- That is not a code bug. The table is created by STEP 1.
--
-- Paste ONE LINE at a time in the TiDB Cloud SQL editor: every statement is on
-- a single line by design, and every table is cabinet_dealz.<table>. No
-- IF NOT EXISTS anywhere, because TiDB Cloud rejects it on CREATE TABLE in some
-- regions.
--
-- Not applied by the application, and never run by CI. Tom runs it by hand.
-- Run this before deploying the coupon backend: order submission writes the
-- coupon code into the commerce snapshot, and the admin tab cannot create a
-- code until the coupons table exists.
--
-- What this adds:
--
--   coupons                          one row per admin-issued code. Percent
--                                    coupons use discountBps (1000 = 10%);
--                                    fixed coupons use discountCents. A null
--                                    affiliateId works on every storefront.
--
--   ...commerce_snapshots.couponCode  the code an order actually used. The
--                                    existing discountAmount column holds the
--                                    amount off, so admin totals and payment
--                                    links keep working.
--
-- The seed row at the end is a harmless smoke test: WELCOME10 takes 10% off
-- merchandise on every store. Delete it from the admin Coupons tab when it is
-- no longer wanted.

-- STEP 1 of 3. Coupons.
CREATE TABLE cabinet_dealz.coupons (id INT NOT NULL AUTO_INCREMENT, code VARCHAR(64) NOT NULL, label VARCHAR(128) NULL, discountType VARCHAR(16) NOT NULL, discountBps INT NOT NULL DEFAULT 0, discountCents INT NOT NULL DEFAULT 0, minSubtotalCents INT NOT NULL DEFAULT 0, maxUses INT NULL DEFAULT NULL, timesUsed INT NOT NULL DEFAULT 0, startsAt TIMESTAMP NULL DEFAULT NULL, endsAt TIMESTAMP NULL DEFAULT NULL, active TINYINT(1) NOT NULL DEFAULT 1, affiliateId INT NULL DEFAULT NULL, createdBy INT NULL DEFAULT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY coupons_code_uq (code), KEY coupons_affiliate_idx (affiliateId), KEY coupons_active_idx (active)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- STEP 2 of 3. Remember which coupon an order used.
ALTER TABLE cabinet_dealz.order_request_commerce_snapshots ADD COLUMN couponCode VARCHAR(64) NULL DEFAULT NULL;

-- STEP 3 of 3. Smoke-test coupon: 10% off merchandise, every store, unlimited uses.
INSERT INTO cabinet_dealz.coupons (code, label, discountType, discountBps, discountCents, minSubtotalCents, maxUses, timesUsed, active) SELECT 'WELCOME10', 'Welcome 10% off', 'percent', 1000, 0, 0, NULL, 0, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM cabinet_dealz.coupons WHERE code = 'WELCOME10');
