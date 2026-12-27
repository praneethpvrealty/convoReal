-- Project-level facts an agent records once for every unit: the RERA
-- number, the land the project sits on, its towers, what sells it and
-- its clubhouse. `detail_sources` names the sites an online lookup
-- drew them from, so a figure can be traced back and checked.
--
-- `rera_number` is free text the agent confirms. It is not the
-- rera_projects registry link (`rera_project_id`), and nothing here
-- verifies it against the RERA portal.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS rera_number TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS total_land_acres NUMERIC;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS towers INTEGER;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS highlights TEXT[] DEFAULT '{}';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS clubhouse TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS detail_sources TEXT[] DEFAULT '{}';
