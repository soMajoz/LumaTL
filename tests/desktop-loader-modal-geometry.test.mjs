import { readFileSync } from "node:fs";
import { it } from "vitest";

it("keeps game details fixed and limits scrolling to the source list", () => {
  const css = readFileSync(new URL("../apps/desktop-loader/src/styles.css", import.meta.url), "utf8");
  const dialogLayout = css.slice(css.lastIndexOf("/* Keep game details anchored"));

  if (!/\.modal\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)[^}]*height:\s*min\(600px,\s*calc\(100dvh - 32px\)\)[^}]*overflow:\s*hidden/s.test(dialogLayout)) {
    throw new Error("The game details window must keep its dimensions independent of content height.");
  }

  if (!/\.modal-cover\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/s.test(dialogLayout)) {
    throw new Error("Game artwork must stay within the fixed dialog frame.");
  }

  if (!/\.modal-cover-image\s*\{[^}]*object-fit:\s*contain;/s.test(dialogLayout)) {
    throw new Error("Game artwork must preserve its full aspect ratio inside the fixed dialog frame.");
  }

  if (!/\.modal-content\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/s.test(dialogLayout)) {
    throw new Error("Game detail content must not create a dialog-wide scrollbar.");
  }

  if (!/\.overview-sources-scroll\s*\{[^}]*overflow-x:\s*hidden;[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/s.test(dialogLayout)) {
    throw new Error("Only the information and links area may scroll, using its external scrollbar rail.");
  }
});
