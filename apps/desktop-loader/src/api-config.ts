export function resolveApiBase(
  configured: string | undefined,
  isDevelopment: boolean,
): string {
  const fallback = "https://api.lumatl.ru";
  const candidate = configured ?? fallback;
  if (isDevelopment && candidate === fallback) return "http://localhost:4317";
  return candidate.replace(/\/+$/, "");
}
