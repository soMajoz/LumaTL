export type UserLoginState = "suspended" | "pending_verification" | "allowed";

export function getUserLoginState(accountActive: boolean, emailVerified: boolean): UserLoginState {
  if (!accountActive) return "suspended";
  return emailVerified ? "allowed" : "pending_verification";
}

export function getUserLoginStateLabel(state: UserLoginState): string {
  if (state === "suspended") return "приостановлен";
  if (state === "pending_verification") return "ожидает подтверждения";
  return "разрешён";
}
