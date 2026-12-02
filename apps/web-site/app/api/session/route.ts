import { NextRequest } from "next/server";
import { currentSessionRequest, loginRequest, logoutRequest } from "../../../lib/account-proxy";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return currentSessionRequest(request);
}

export function POST(request: NextRequest) {
  return loginRequest(request);
}

export function DELETE(request: NextRequest) {
  return logoutRequest(request);
}
