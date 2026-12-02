export function formatRussianCount(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const absoluteCount = Math.abs(count);
  const lastTwoDigits = absoluteCount % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 14) return `${count} ${many}`;

  switch (absoluteCount % 10) {
    case 1:
      return `${count} ${one}`;
    case 2:
    case 3:
    case 4:
      return `${count} ${few}`;
    default:
      return `${count} ${many}`;
  }
}

export function formatRussianCountNoun(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const absoluteCount = Math.abs(count);
  const lastTwoDigits = absoluteCount % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 14) return many;

  switch (absoluteCount % 10) {
    case 1:
      return one;
    case 2:
    case 3:
    case 4:
      return few;
    default:
      return many;
  }
}

export function formatGameStartupError(message: string): string | null {
  const match = /^game process exited during startup \(code ([^)]+)\)$/i.exec(message.trim());
  if (!match) return null;
  return `Игра закрылась во время запуска (код ${match[1]}).`;
}

const gameVerificationCopy: Record<string, string> = {
  "game folder does not exist": "Папка с игрой не найдена.",
  "missing game directory": "В папке не найден каталог «game».",
  "no Ren'Py archive, script or executable detected": "Не найдены файлы игры Ren’Py.",
  "game version does not match the selected title version": "Версия игры не совпадает с версией в карточке.",
  "no expected game executable was found": "Не найден исполняемый файл этой игры.",
  "game fingerprint changed since verification": "Файлы игры изменились после предыдущей проверки.",
};

function translateGameVerificationReason(reason: string): string | null {
  const normalized = reason.trim();
  if (gameVerificationCopy[normalized]) return gameVerificationCopy[normalized];

  const missingFile = /^missing required game file: (.+)$/i.exec(normalized);
  if (missingFile) return `Не найден обязательный файл игры: ${missingFile[1]}.`;

  const invalidRule = /^invalid identity rule path: (.+)$/i.exec(normalized);
  if (invalidRule) return `В правилах игры указан некорректный путь: ${invalidRule[1]}.`;

  return null;
}

export function formatGameVerificationReasons(reasons: readonly string[]): string {
  const cleaned = reasons.map((reason) => reason.trim()).filter(Boolean);
  if (!cleaned.length) return "Проверка папки не пройдена.";
  return cleaned
    .map((reason) => translateGameVerificationReason(reason) ?? "Проверка папки не пройдена.")
    .join(" · ");
}

export function formatGameVerificationError(message: string): string | null {
  const reasons = message.split(/\s*;\s*/).map((reason) => reason.trim()).filter(Boolean);
  if (!reasons.length || reasons.some((reason) => !translateGameVerificationReason(reason))) return null;
  return formatGameVerificationReasons(reasons);
}

const bugReportRequestTooLargeCopy = "Обращение с вложениями превышает лимит размера. Уменьшите файлы или удалите часть вложений.";
const bugReportAttachmentLimitsCopy = "Превышены лимиты вложений: не более 3 файлов, до 3 МБ каждый и до 8 МБ суммарно.";
const bugReportAttachmentTypeCopy = "Файл не принят. Поддерживаются PNG, JPG/JPEG и WebP; расширение, тип и содержимое файла должны совпадать.";

const bugReportErrorCopy: Record<string, string> = {
  bug_report_attachments_too_large: bugReportAttachmentLimitsCopy,
  invalid_bug_report_attachments: bugReportAttachmentTypeCopy,
  invalid_bug_report_multipart: "Не удалось прочитать форму обращения. Проверьте вложения и повторите отправку.",
  attachments_require_multipart: "Не удалось передать вложения в поддерживаемом формате. Повторите отправку из Лаунчера.",
  request_body_too_large: bugReportRequestTooLargeCopy,
  "api 413": bugReportRequestTooLargeCopy,
  "payload too large": bugReportRequestTooLargeCopy,
  "request entity too large": bugReportRequestTooLargeCopy,
  "fst_req_file_too_large": bugReportAttachmentLimitsCopy,
  "fst_files_limit": bugReportAttachmentLimitsCopy,
  "fst_parts_limit": bugReportAttachmentLimitsCopy,
};

export function readLauncherErrorMessage(error: unknown): string {
  let message = "";
  if (typeof error === "string") message = error.trim();
  else if (error instanceof Error) message = error.message.trim();
  else if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    message = error.message.trim();
  }

  const normalizedMessage = message.toLowerCase();
  if (bugReportErrorCopy[normalizedMessage]) return bugReportErrorCopy[normalizedMessage];
  if (/^(?:api\s+)?413$|payload (?:too large|limit exceeded)|request (?:entity|body) too large/i.test(message)) {
    return bugReportRequestTooLargeCopy;
  }
  return message;
}
