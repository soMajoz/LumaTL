ALTER TABLE users
  ADD COLUMN IF NOT EXISTS profile_avatar_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'users'::regclass
       AND conname = 'users_profile_avatar_id_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_profile_avatar_id_check
      CHECK (
        profile_avatar_id IS NULL OR profile_avatar_id IN (
          'cat', 'dog', 'rabbit', 'bird', 'fish', 'moon', 'sun', 'star', 'orbit', 'cloud-moon',
          'gamepad', 'rocket', 'ghost', 'sparkles', 'gem', 'heart', 'leaf', 'flower', 'flame', 'shield'
        )
      );
  END IF;
END $$;
