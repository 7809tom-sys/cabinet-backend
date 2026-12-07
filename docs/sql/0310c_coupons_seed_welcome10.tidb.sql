-- STEP 3 of 3: seed the WELCOME10 test coupon (10% off, every store, unlimited uses).
INSERT INTO cabinet_dealz.coupons (code, label, discountType, discountBps, discountCents, minSubtotalCents, maxUses, timesUsed, active) SELECT 'WELCOME10', 'Welcome 10% off', 'percent', 1000, 0, 0, NULL, 0, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM cabinet_dealz.coupons WHERE code = 'WELCOME10');
