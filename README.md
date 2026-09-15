# LumaTL

Private translation loader for Ren'Py games. LumaTL installs only translation data and launches the user's existing game with a local translation provider. It does not distribute original game files.

## Workspace

- `apps/desktop-loader` - React/Vite desktop loader preview and Tauri host boundary.
- `apps/web-site` - public product and account surface.
- `apps/admin-panel` - release management surface.
- `apps/api-server` - subscription and package API foundation.
- `packages/renpy-adapter` - Ren'Py detection and runtime launch plan.
- `packages/shared-types` - package manifests and API contracts.
- `packages/shared-ui` - LumaTL tokens and brand primitives.
- `tools/package-builder` - signed package manifest builder.
- `tools/renpy-inspector` - game folder inspection CLI.

## Commands

```powershell
pnpm install
pnpm test
pnpm --filter @lumatl/desktop-loader dev
```

The first MVP intentionally uses a local provider process at game launch. Translation payloads remain encrypted at rest and are delivered only after subscription validation. A production build must replace the development HTTP bridge with a Windows named-pipe implementation and real package delivery credentials.

## Version-aware release selection

The shared domain contract selects the newest eligible `published` translation release for the verified game version. The user chooses or confirms the game installation; the user does not choose a translation package.

The demo API exposes the current resolver through:

```text
GET /games/game-aurora/translation?version=3
```

The response contains the selected release or a stable reason such as `no_compatible_release`. The resolver never substitutes a nearby version: a game detected as `2` does not receive a package targeting `2.1.2`, while a game detected as `3` receives the newest active published release targeting `3`. The endpoint is demo-only until authenticated entitlement checks and persistent release data are connected.
