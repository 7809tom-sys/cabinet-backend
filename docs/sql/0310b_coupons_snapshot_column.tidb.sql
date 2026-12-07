-- STEP 2 of 3: record which coupon an order used.
ALTER TABLE cabinet_dealz.order_request_commerce_snapshots ADD COLUMN couponCode VARCHAR(64) NULL DEFAULT NULL;
