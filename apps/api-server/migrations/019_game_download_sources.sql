ALTER TABLE game_sources DROP CONSTRAINT IF EXISTS game_sources_type_check;

ALTER TABLE game_sources
  ADD CONSTRAINT game_sources_type_check
  CHECK (type IN ('download', 'official_store', 'developer', 'publisher', 'project', 'other'));
