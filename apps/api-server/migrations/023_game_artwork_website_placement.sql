ALTER TABLE game_artwork
  DROP CONSTRAINT IF EXISTS game_artwork_asset_kind_check;

ALTER TABLE game_artwork
  ADD CONSTRAINT game_artwork_asset_kind_check
  CHECK (asset_kind IN ('shared', 'spotlight', 'website', 'card', 'portrait'));
