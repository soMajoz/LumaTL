import { NextRequest } from "next/server";
import { authenticatedAccountRequest } from "../../../../lib/account-proxy";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  return authenticatedAccountRequest(request, "/auth/password/change", "POST", body);
}
