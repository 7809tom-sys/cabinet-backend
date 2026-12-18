-- 0313 Multi-Unit Builder — part 14 of 14
-- Run this after part 01 (and after all tables exist).
-- Safe to re-run (INSERT IGNORE).

INSERT IGNORE INTO cabinet_dealz.multi_unit_partners
  (name, partnerType, legalName, country, isActive, isLiveForQuotes, commissionRateBps, minimumContainerLoads, flatPackCabinetsPerContainer, notes)
VALUES
  ('Milestone Cabinetry', 'factory', 'Milestone Cabinetry', 'United States', 1, 0, NULL, 1, 700, 'First partner (distributor with its own factory and nine warehouses). Live status and commission rate pending owner confirmation.'),
  ('Cabo Cabinetry', 'factory', 'Cabo Cabinetry', 'Mexico', 1, 0, NULL, 1, 700, 'Original bulk-order example. Live status and commission rate pending owner confirmation.'),
  ('Pelican International', 'pelican', 'Pelican International', 'United States', 1, 1, NULL, 1, NULL, 'Pelican container orders: backsplash, sink, faucet and flooring. Separate from cabinet factories.'),
  ('Hardware Resources', 'hardware_supplier', 'Hardware Resources', 'United States', 1, 0, NULL, 1, NULL, 'Existing hardware catalog supplier. Quote recipient and live status pending owner confirmation.');
