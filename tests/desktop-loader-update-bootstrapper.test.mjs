import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const nsis = readFileSync(new URL("../tools/windows-update-bootstrapper/Update.nsi", import.meta.url), "utf8");
const hooks = readFileSync(new URL("../apps/desktop-loader/src-tauri/windows/hooks.nsh", import.meta.url), "utf8");
const powershell = readFileSync(new URL("../tools/windows-update-bootstrapper/Install-LumaTL-Update.ps1", import.meta.url), "utf8");
const updater = readFileSync(new URL("../apps/desktop-loader/src-tauri/src/update.rs", import.meta.url), "utf8");

it("keeps the first update silent, unprivileged, version-checked, and recoverable", () => {
  expect(nsis).toMatch(/RequestExecutionLevel user/);
  expect(nsis).toMatch(/SilentInstall silent/);
  expect(nsis).toMatch(/launcher-setup\.exe/);
  expect(nsis).toMatch(/Install-LumaTL-Update\.ps1/);

  expect(hooks).toMatch(/SetShellVarContext current/);
  expect(hooks).toMatch(/CreateShortCut "\$SMPROGRAMS\\LumaTL\\LumaTL\.lnk" "\$INSTDIR\\lumatl-loader\.exe"/);
  expect(hooks).toMatch(/Delete "\$SMPROGRAMS\\LumaTL\\LumaTL\.lnk"/);

  expect(powershell).toMatch(/CloseMainWindow\(\)/);
  expect(powershell).toMatch(/\.Kill\(\)/);
  expect(powershell).toMatch(/-ArgumentList "\/S \/UPDATE"/);
  expect(powershell).toMatch(/installedVersion -ne \$ExpectedVersion/);
  expect(powershell).toMatch(/active-install\.json/);
  expect(powershell).toMatch(/Microsoft\\Windows\\Start Menu\\Programs\\LumaTL\\LumaTL\.lnk/);
  expect(powershell).toMatch(/CreateShortcut\(\$shortcutPath\)/);
  expect(powershell).toMatch(/Start-Process -FilePath \$previousLauncherPath/);

  expect(updater).toMatch(/Start-Process -FilePath \$installer -ArgumentList '\/S \/UPDATE'/);
  expect(updater).toContain("if (-not $runningTarget) {{ Start-Process -FilePath $targetLauncher }}");
});
