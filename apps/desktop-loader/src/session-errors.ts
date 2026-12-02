export function isExpiredSessionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message === "authentication_required" || /^API 401$/i.test(error.message);
}
