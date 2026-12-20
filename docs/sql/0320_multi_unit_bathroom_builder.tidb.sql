-- Multi-Unit Builder: add the Bathroom builder project type.
-- Run after 0313_multi_unit_builder.tidb.sql on an existing database.
--
-- The new enum member is appended after the four original values so every
-- stored projectType keeps its current value. Safe to re-run.

ALTER TABLE cabinet_dealz.multi_unit_projects
  MODIFY COLUMN projectType ENUM('apartment','hotel','mixed_use','other','bathroom_builder')
    NOT NULL DEFAULT 'apartment';
