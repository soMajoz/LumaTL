import { describe, expect, it } from "vitest";
import { formatGameStartupError, formatGameVerificationError, formatGameVerificationReasons, formatRussianCount, readLauncherErrorMessage } from "../apps/desktop-loader/src/ui-copy";

describe("desktop launcher Russian counts", () => {
  it.each([
    [0, "перевод", "перевода", "переводов", "0 переводов"],
    [1, "перевод", "перевода", "переводов", "1 перевод"],
    [2, "перевод", "перевода", "переводов", "2 перевода"],
    [5, "перевод", "перевода", "переводов", "5 переводов"],
    [11, "перевод", "перевода", "переводов", "11 переводов"],
    [21, "игра", "игры", "игр", "21 игра"],
    [24, "игра", "игры", "игр", "24 игры"],
    [25, "игра", "игры", "игр", "25 игр"],
  ])("formats %i using the correct Russian form", (count, one, few, many, expected) => {
    expect(formatRussianCount(count, one, few, many)).toBe(expected);
  });
});

describe("desktop launcher game startup errors", () => {
  it("reads string errors returned by native Tauri commands", () => {
    expect(readLauncherErrorMessage("game process exited during startup (code 0)"))
      .toBe("game process exited during startup (code 0)");
  });

  it("localizes an early game process exit and includes its exit code", () => {
    expect(formatGameStartupError("game process exited during startup (code 1)"))
      .toBe("Игра закрылась во время запуска (код 1).");
  });

  it("does not claim unrelated launcher errors are startup exits", () => {
    expect(formatGameStartupError("authentication_required")).toBeNull();
  });
});

describe("desktop launcher game folder verification copy", () => {
  it("translates native validation reasons into actionable Russian messages", () => {
    expect(formatGameVerificationReasons([
      "missing game directory",
      "no Ren'Py archive, script or executable detected",
      "no expected game executable was found",
      "missing required game file: game/options.rpy",
    ])).toBe("В папке не найден каталог «game». · Не найдены файлы игры Ren’Py. · Не найден исполняемый файл этой игры. · Не найден обязательный файл игры: game/options.rpy.");
  });

  it("translates verification errors joined by the native launch path", () => {
    expect(formatGameVerificationError("game folder does not exist; missing required game file: game/options.rpy"))
      .toBe("Папка с игрой не найдена. · Не найден обязательный файл игры: game/options.rpy.");
  });

  it("leaves unrelated native errors to the normal error handling", () => {
    expect(formatGameVerificationError("could not inspect game startup: error" )).toBeNull();
  });
});

describe("desktop launcher bug report upload errors", () => {
  it.each([
    ["bug_report_attachments_too_large", "Превышены лимиты вложений: не более 3 файлов, до 3 МБ каждый и до 8 МБ суммарно."],
    ["invalid_bug_report_attachments", "Файл не принят. Поддерживаются PNG, JPG/JPEG и WebP; расширение, тип и содержимое файла должны совпадать."],
    ["FST_FILES_LIMIT", "Превышены лимиты вложений: не более 3 файлов, до 3 МБ каждый и до 8 МБ суммарно."],
    ["API 413 Request Entity Too Large", "Обращение с вложениями превышает лимит размера. Уменьшите файлы или удалите часть вложений."],
  ])("translates server upload error %s", (error, expected) => {
    expect(readLauncherErrorMessage(error)).toBe(expected);
  });
});
