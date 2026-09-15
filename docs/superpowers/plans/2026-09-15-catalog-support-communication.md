# Catalog, Support, and Communication Foundation

## Goal

Add server-owned catalog taxonomy, approved game sources, structured bug reports, notifications, and the four-space chat ACL without compiling game-specific categories or access rules into the launcher.

## Constraints

- The launcher renders server data and never receives executable code from the server.
- A publisher can work only with assigned titles and cannot see private account, payment, or device data.
- Publishers can read public user discussions and technical bug threads and reply on assigned-title threads.
- Moderators can access every space except administration; customers can access only the public user space and their own private support threads.
- Bug reports keep the exact game version and selected release so fixes remain auditable.
- Sources are public only after approval; publisher removal is archive/revoke, not physical deletion.

## Tasks

1. Add shared catalog, source, bug-report, notification, and chat models plus pure access/routing policies.
2. Add API demo endpoints for taxonomy, sources, bug reports, notifications, and visible chat spaces.
3. Add migration contract for the new records and test API behavior.
4. Add launcher rendering for server taxonomy, game sources, bug-report entry, and role-filtered chat navigation.

## Verification

- Focused shared policy and API contract tests.
- Full `pnpm test`, root typecheck, package builds, and `git diff --check`.
- No game/category-specific compile-time lists are introduced into the launcher data model.
