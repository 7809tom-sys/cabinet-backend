-- Affiliate guide opens and feedback. File number 0313. 0312 is the highest on
-- main at the time of writing; bump at merge if a sibling takes 0313.
--
-- TiDB Cloud SQL editor. Paste each numbered block on its own; one statement
-- per block. Every table is cabinet_dealz.<table>. Not applied by the app and
-- never run by CI. Tom runs it by hand.
--
-- Why (Tom, Dec 2026): see which library guides affiliates open, and let each
-- person give a guide a thumbs up or thumbs down and leave a comment. Admin
-- sees everything; an affiliate never sees another affiliate's thumbs, comment
-- or any counts.
--
-- What this adds. Two NEW tables; nothing existing is changed or deleted:
--   affiliate_guide_opens     one row each time a person opens a published,
--                             affiliate-visible LIBRARY document
--                             (affiliate_literature, the PDFs in the admin
--                             library). Not the in-app guides
--                             (affiliate_resources).
--   affiliate_guide_feedback  one thumbs up or down (helpful = 1 or 0) and an
--                             optional comment per guide per PERSON. The server
--                             accepts only up or down, and refuses feedback
--                             unless an open is recorded for that person and
--                             guide.
-- "Unique affiliates" in the admin view counts stores (affiliateId), not people.
-- "% helpful" = thumbs up / all thumbs for that guide.
-- No cost or margin columns.
--
-- Before this is run, the site keeps working: opening a guide works as today,
-- no opens are recorded, and the thumbs buttons say feedback is not available
-- yet.
--
-- Safe to run twice: blocks 2 and 3 use CREATE TABLE IF NOT EXISTS, so a
-- second run changes nothing (TiDB may show a "table already exists" note).
-- Block 1 shows whether the tables were already there before you start.

-- 1. Read-only: confirm neither table exists yet. Expect zero rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('affiliate_guide_opens', 'affiliate_guide_feedback');

-- 2. Guide opens. One row per open; counts are worked out from these rows.
CREATE TABLE IF NOT EXISTS cabinet_dealz.affiliate_guide_opens (id INT NOT NULL AUTO_INCREMENT, literatureId INT NOT NULL, affiliateId INT NOT NULL, userId INT NOT NULL, openedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY affiliate_guide_opens_guide_store_idx (literatureId, affiliateId), KEY affiliate_guide_opens_user_guide_idx (userId, literatureId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Guide feedback. helpful: 1 = thumbs up, 0 = thumbs down. The UNIQUE key keeps one vote per guide per person; voting again changes it.
CREATE TABLE IF NOT EXISTS cabinet_dealz.affiliate_guide_feedback (id INT NOT NULL AUTO_INCREMENT, literatureId INT NOT NULL, affiliateId INT NOT NULL, userId INT NOT NULL, helpful TINYINT(1) NOT NULL, comment TEXT NULL, handledAt TIMESTAMP NULL DEFAULT NULL, handledByUserId INT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY affiliate_guide_feedback_guide_user_uq (literatureId, userId), KEY affiliate_guide_feedback_store_idx (affiliateId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Read-only: confirm both tables now exist. Expect two rows.
SELECT table_name FROM information_schema.tables WHERE table_schema = 'cabinet_dealz' AND table_name IN ('affiliate_guide_opens', 'affiliate_guide_feedback');

-- 5. Read-only: both tables start empty. Expect 0 and 0.
SELECT (SELECT COUNT(*) FROM cabinet_dealz.affiliate_guide_opens) AS opens, (SELECT COUNT(*) FROM cabinet_dealz.affiliate_guide_feedback) AS feedback;

-- 6.
COMMIT;

-- 7.
SELECT 'COMMITTED';
