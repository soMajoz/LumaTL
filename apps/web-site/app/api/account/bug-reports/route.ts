import { NextRequest } from "next/server";
import { authenticatedAccountProxy } from "../../../../lib/account-proxy";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return authenticatedAccountProxy(request, `/me/bug-reports${request.nextUrl.search}`);
}
