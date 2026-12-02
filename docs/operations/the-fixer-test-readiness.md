# The Fixer test readiness

The local fixture is at `E:\ht\TheFixer-0.3.6.37-pc`. The fixture contains the
Ren'Py game files, `TheFixer.exe`, `TheFixer-32.exe`, and localization audit
outputs. It is a locally owned/authorized QA fixture for the publication and
launcher vertical slice.

## Safe test boundary

- Do not upload, copy, or publish original game files.
- Do not modify the fixture while validating launcher behavior.
- Register only the exact executable identity and version needed by the test.
- Publish only the translation artifact through the existing encrypted,
  approved-release workflow.
- Use a staging account and a disposable device binding.

## Planned QA sequence

1. Verify the fixture folder and executable identity with the native loader.
2. Build an exact-version translation artifact from the completed localization.
3. Upload, validate, review, approve, and publish the artifact in staging.
4. Open the game card in the loader and verify the selected release.
5. Create a launch session and start the existing provider/bootstrap flow.
6. Confirm `provider_started`, `game_started`, heartbeat, `game_exited`, and
   cleanup events.
7. Confirm the user-facing activity aggregates update without exposing paths,
   tokens, or diagnostic payloads.

This note intentionally records the mechanism and boundaries only; no game
content is copied into the LumaTL repository.

## Local staging evidence — October 1, 2026

The local API smoke reached the protected provider boundary with a freshly
signed The Fixer package:

- exact game version: `7.5.3`;
- translation package version: `0.3.6.37-ru.1`;
- `36,047` QA-approved mapping entries;
- RSA manifest verification passed;
- draft card → published card → release upload → approval → publish passed;
- verified installation and launch session were created;
- provider grant returned an encrypted artifact and a provider session token.

The remaining manual step is launching the actual Windows game from the Tauri
debug window and observing an in-game translated line. The local Computer Use
RPC was unavailable during this run, so that final visual/native interaction
was not claimed as passed.

## Native Windows QA line — October 16, 2026

The owner authorized temporary changes to the clean QA copy at+`C:\Users\gagar\Downloads\Новая папка\TheFixer-0.3.6.37-pc` for this test.
The older `E:\ht\TheFixer-0.3.6.37-pc` fixture remains unchanged.

The ignored Rust test `launches_real_renpy_and_translates_a_qa_line_through_the_native_provider`
passed against Ren'Py 7.5.3. It invoked the native `launch_translated_game`
flow against a loopback-only mock API and an ephemeral AES-GCM test artifact,
added a temporary `before_main_menu` QA line, observed a provider translation
match plus `provider_started`, `game_started`, `heartbeat`, and `game_exited`,
then verified cleanup of the bootstrap and QA overlay files. The game process
was stopped by the test after the heartbeat. No `.env` or external credentials
were used.

This confirms the actual Ren'Py text-filter/provider path and native process
lifecycle. A screenshot or separate visual inspection of the rendered line was
not captured; the test asserts that the translated response reached Ren'Py.
