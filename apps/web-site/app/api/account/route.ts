import { NextRequest } from "next/server";
import { authenticatedAccountRequest } from "../../../lib/account-proxy";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return authenticatedAccountRequest(request, "/me/cabinet", "GET");
}
