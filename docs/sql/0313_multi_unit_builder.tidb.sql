-- Multi-Unit Builder (file 0313; 0312 is the highest sibling at the time of
-- writing — bump at merge if a sibling takes 0313). Run these statements once
-- in the TiDB Cloud SQL editor. Not applied by the app.
--
-- Run the WHOLE file, from the first CREATE TABLE through the final INSERT
-- IGNORE. Running only the partner seed at the bottom fails with
-- "Table 'cabinet_dealz.multi_unit_partners' doesn't exist" because the tables
-- above it have not been created yet.
--
-- If the SQL editor rejects this combined file as too large, or executes only
-- one statement per Run, use the one-statement files in
-- ./0313_multi_unit_builder/ (start with README.md there).
--
-- A builder designs each distinct floor plan once, gives it a unit count, and
-- receives one rolled-up cabinet build order. Unit counts belong to floor plans
-- only. Finish batches assign some of those units to a finish/style override;
-- they do not own a unit count of their own.
--
-- Prices are deliberately absent. Commission is an internal per-partner setting
-- (commissionRateBps) and is nullable until negotiated.

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_partners (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(200) NOT NULL,
  partnerType ENUM('factory','countertop_fabricator','hardware_supplier','pelican','other') NOT NULL DEFAULT 'factory',
  legalName VARCHAR(256) NULL,
  contactName VARCHAR(200) NULL,
  contactEmail VARCHAR(320) NULL,
  phone VARCHAR(64) NULL,
  country VARCHAR(64) NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  isLiveForQuotes TINYINT(1) NOT NULL DEFAULT 0,
  commissionRateBps INT NULL,
  minimumContainerLoads INT NOT NULL DEFAULT 1,
  flatPackCabinetsPerContainer INT NULL DEFAULT 700,
  assembledCabinetsPerContainer INT NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_partners_type_idx (partnerType, isActive, isLiveForQuotes)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_projects (
  id INT NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  location VARCHAR(256) NULL,
  projectType ENUM('apartment','hotel','mixed_use','other','bathroom_builder') NOT NULL DEFAULT 'apartment',
  totalUnitCount INT NOT NULL DEFAULT 0,
  finishType ENUM('paint','stain') NOT NULL DEFAULT 'paint',
  finishColorCode VARCHAR(32) NULL,
  finishColorName VARCHAR(128) NULL,
  finishColorHex VARCHAR(16) NULL,
  woodSpecies VARCHAR(128) NULL,
  doorStyleId INT NULL,
  countertopProductId VARCHAR(64) NULL,
  countertopProductName VARCHAR(256) NULL,
  countertopProductCode VARCHAR(64) NULL,
  backsplashProductId VARCHAR(64) NULL,
  backsplashProductName VARCHAR(256) NULL,
  backsplashProductCode VARCHAR(64) NULL,
  sinkProductId VARCHAR(64) NULL,
  sinkProductName VARCHAR(256) NULL,
  sinkProductCode VARCHAR(64) NULL,
  faucetProductId VARCHAR(64) NULL,
  faucetProductName VARCHAR(256) NULL,
  faucetProductCode VARCHAR(64) NULL,
  flooringProductId VARCHAR(64) NULL,
  flooringProductName VARCHAR(256) NULL,
  flooringProductCode VARCHAR(64) NULL,
  hardwarePullId VARCHAR(64) NULL,
  hardwarePullName VARCHAR(256) NULL,
  hardwarePullSku VARCHAR(128) NULL,
  hardwareKnobId VARCHAR(64) NULL,
  hardwareKnobName VARCHAR(256) NULL,
  hardwareKnobSku VARCHAR(128) NULL,
  cabinetAssembly ENUM('flat_packed','assembled') NOT NULL DEFAULT 'flat_packed',
  status ENUM('designing','quote_requested','price_agreed','sample_in_production','sample_shipped','sample_approved','released_to_production') NOT NULL DEFAULT 'designing',
  sampleStatus ENUM('none','in_production','shipped','approved','rejected') NOT NULL DEFAULT 'none',
  awardedFactoryPartnerId INT NULL,
  priceAgreedAt TIMESTAMP NULL,
  crmDealId INT NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_projects_user_idx (userId),
  KEY multi_unit_projects_status_idx (status),
  KEY multi_unit_projects_crm_idx (crmDealId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_floor_plans (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  roomType VARCHAR(48) NOT NULL DEFAULT 'Kitchen',
  unitCount INT NOT NULL DEFAULT 0,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_floor_plans_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A floor plan carries several room designs (kitchen, bathroom, laundry,
-- closets, vanities, hotel room furniture). They share the floor plan's unit
-- count, so quantities multiply by that count once.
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

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_finish_batches (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  finishColorCode VARCHAR(32) NULL,
  finishName VARCHAR(128) NULL,
  finishHex VARCHAR(16) NULL,
  doorStyleId INT NULL,
  countertopProductId VARCHAR(64) NULL,
  countertopProductName VARCHAR(256) NULL,
  countertopProductCode VARCHAR(64) NULL,
  notes TEXT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_finish_batches_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_sku_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  masterCode VARCHAR(64) NOT NULL,
  factorySku VARCHAR(64) NOT NULL,
  factoryDescription VARCHAR(256) NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_sku_map_partner_idx (partnerId),
  UNIQUE KEY multi_unit_factory_sku_map_partner_code_uq (partnerId, masterCode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_finish_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  finishType ENUM('paint','stain') NOT NULL DEFAULT 'paint',
  finishColorCode VARCHAR(32) NOT NULL,
  finishColorName VARCHAR(128) NULL,
  doorStyleId INT NULL,
  factoryFinishCode VARCHAR(64) NULL,
  factoryFinishName VARCHAR(160) NOT NULL,
  approvalStatus ENUM('draft','approved','rejected') NOT NULL DEFAULT 'draft',
  approvedByUserId INT NULL,
  approvedAt TIMESTAMP NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_finish_map_partner_idx (partnerId),
  KEY multi_unit_factory_finish_map_partner_finish_idx (partnerId, finishType, finishColorCode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_factory_door_style_map (
  id INT NOT NULL AUTO_INCREMENT,
  partnerId INT NOT NULL,
  doorStyleId INT NOT NULL,
  factoryDoorStyleCode VARCHAR(64) NULL,
  factoryDoorStyleName VARCHAR(160) NOT NULL,
  approvalStatus ENUM('draft','approved','rejected') NOT NULL DEFAULT 'draft',
  approvedByUserId INT NULL,
  approvedAt TIMESTAMP NULL,
  notes TEXT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_factory_door_style_map_partner_idx (partnerId),
  UNIQUE KEY multi_unit_factory_door_style_map_partner_style_uq (partnerId, doorStyleId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_quote_requests (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  partnerId INT NOT NULL,
  kind ENUM('factory','countertop','hardware','pelican') NOT NULL,
  status ENUM('draft','sent','responded','accepted','declined','cancelled') NOT NULL DEFAULT 'draft',
  sentAt TIMESTAMP NULL,
  respondedAt TIMESTAMP NULL,
  quotedAmount DECIMAL(14,2) NULL,
  quoteCurrency VARCHAR(8) NOT NULL DEFAULT 'USD',
  factoryMessage TEXT NULL,
  payload JSON NULL,
  emailStatus VARCHAR(16) NULL,
  emailError VARCHAR(512) NULL,
  createdByUserId INT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_quote_requests_project_idx (projectId),
  KEY multi_unit_quote_requests_partner_idx (partnerId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_samples (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  partnerId INT NULL,
  round INT NOT NULL DEFAULT 1,
  status ENUM('in_production','shipped','approved','rejected') NOT NULL DEFAULT 'in_production',
  doorStyleId INT NULL,
  finishType ENUM('paint','stain') NOT NULL DEFAULT 'paint',
  finishColorCode VARCHAR(32) NULL,
  finishColorName VARCHAR(128) NULL,
  factoryFinishName VARCHAR(160) NULL,
  trackingNumber VARCHAR(160) NULL,
  carrier VARCHAR(80) NULL,
  requestedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  shippedAt TIMESTAMP NULL,
  deliveredAt TIMESTAMP NULL,
  approvedAt TIMESTAMP NULL,
  rejectedAt TIMESTAMP NULL,
  rejectionReason TEXT NULL,
  dueAt TIMESTAMP NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_samples_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cabinet_dealz.multi_unit_custom_requests (
  id INT NOT NULL AUTO_INCREMENT,
  projectId INT NOT NULL,
  userId INT NOT NULL,
  description TEXT NOT NULL,
  status ENUM('open','followed_up','closed') NOT NULL DEFAULT 'open',
  crmActivityId INT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY multi_unit_custom_requests_project_idx (projectId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- First-release partner records. Live flags are deliberately false for the
-- factories and hardware supplier until the owner confirms which are live.
-- The commission rate is left NULL (per-partner negotiation, not a fixed 3-4%).
INSERT IGNORE INTO cabinet_dealz.multi_unit_partners
  (name, partnerType, legalName, country, isActive, isLiveForQuotes, commissionRateBps, minimumContainerLoads, flatPackCabinetsPerContainer, notes)
VALUES
  ('Milestone Cabinetry', 'factory', 'Milestone Cabinetry', 'United States', 1, 0, NULL, 1, 700, 'First partner (distributor with its own factory and nine warehouses). Live status and commission rate pending owner confirmation.'),
  ('Cabo Cabinetry', 'factory', 'Cabo Cabinetry', 'Mexico', 1, 0, NULL, 1, 700, 'Original bulk-order example. Live status and commission rate pending owner confirmation.'),
  ('Pelican International', 'pelican', 'Pelican International', 'United States', 1, 1, NULL, 1, NULL, 'Pelican container orders: backsplash, sink, faucet and flooring. Separate from cabinet factories.'),
  ('Hardware Resources', 'hardware_supplier', 'Hardware Resources', 'United States', 1, 0, NULL, 1, NULL, 'Existing hardware catalog supplier. Quote recipient and live status pending owner confirmation.');

-- Use the named row only when the table was just seeded. Nothing destructive.
-- To add the first countertop fabricator, use Admin → Multi-Unit Builder →
-- Partners; the open decision names no fabricator yet.
