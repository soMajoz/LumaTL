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
