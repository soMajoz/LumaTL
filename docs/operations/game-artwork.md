# Game artwork workflow

Game artwork is configured from the admin panel under **Игры → Изображения**. Creating a draft opens this editor for the new game immediately, so a card can be composed before it is published.

## Formats and placement

- **Общий исходник** can be reused at any placement. Each placement has independent horizontal and vertical crop positions.
- **Баннер «Вернуться к игре»** is a separate long 2.4:1 library banner. It can use the shared source or its own uploaded file.
- **Каталог сайта** is a separate 16:9 image used on the public game catalog.
- **Каталог Лаунчера** is the app's 1.24:1 library/catalog card image.
- **Окно игры** is the 0.7:1 portrait image used in the game's detail view and its launcher preview.
- Recommended source sizes are 2400 × 1000 px for the return banner, 1600 × 900 px for the website catalog, 800 × 640 px for the launcher catalog, and 900 × 1300 px for the portrait. These are guidance, and each preview shows the actual `cover` crop for that placement.

## Upload limits

PNG, JPG/JPEG, and WebP are accepted. One image can be at most 2 MiB; all image files for a game can total at most 8 MiB. Images are limited to 8192 × 8192 pixels and 40 megapixels. The API checks extension, declared MIME type, image signature, and dimensions before storing bytes in PostgreSQL. Files are not written to the application filesystem.

The site uses the website placement on public catalog cards. The launcher uses the long placement for its last-played library banner, the card placement for app game cards, and the portrait placement in a game's detail view. Existing local `/assets/...` `cover_url` values remain a fallback for games without uploaded artwork. Public site image requests are proxied through the site so the browser never needs a separately configured API origin.

The additive `022_game_artwork` and `023_game_artwork_website_placement` migrations are applied by the API's normal migration runner. Existing `022` assets and crop settings remain intact; new placements default to the shared source and can be changed independently. A production database receives migrations only when the API deployment runs with the configured `DATABASE_URL`.
