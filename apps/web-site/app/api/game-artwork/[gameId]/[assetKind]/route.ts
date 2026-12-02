import { NextRequest } from "next/server";
import { publicGameArtworkRequest } from "../../../../../lib/account-proxy";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ gameId: string; assetKind: string }> };

export async function GET(request: NextRequest, context: Context) {
  const { gameId, assetKind } = await context.params;
  return publicGameArtworkRequest(gameId, assetKind, request.nextUrl.searchParams.get("v"), request.headers.get("if-none-match"));
}
