import { NextRequest, NextResponse } from "next/server";
import { publicAccountRequest } from "../../../../lib/account-proxy";

export const dynamic = "force-dynamic";

const apiRoutes: Record<string, string> = {
  register: "/auth/register",
  "verify-email": "/auth/verify-email",
  "resend-verification": "/auth/resend-verification",
  "password-reset-request": "/auth/password-reset/request",
  "password-reset-confirm": "/auth/password-reset/confirm",
};

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  const apiPath = apiRoutes[action];
  if (!apiPath) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return publicAccountRequest(request, apiPath);
}
