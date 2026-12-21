-- TiDB SQL editor version. Numbered 0320. Not applied; Tom pastes it by hand.
-- Add-only. One table: the single $9.99 Auto Design credit per verified phone.
-- Run this BEFORE setting AUTO_DESIGN_ORDER_CREDIT=on on Railway.
CREATE TABLE IF NOT EXISTS cabinet_dealz.auto_design_order_credits (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, phoneHash VARCHAR(64) NOT NULL, userId INT NOT NULL, purchaseId INT NOT NULL, orderId INT NOT NULL, creditCents INT NOT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY auto_design_order_credits_phone_uq (phoneHash), UNIQUE KEY auto_design_order_credits_order_uq (orderId));
