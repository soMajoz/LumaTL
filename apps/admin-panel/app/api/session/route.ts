import { NextRequest } from "next/server";
import { currentStaffSession, signIn, signOut } from "../../../lib/auth-proxy";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return currentStaffSession(request);
}

export function POST(request: NextRequest) {
  return signIn(request);
}

export function DELETE(request: NextRequest) {
  return signOut(request);
}
