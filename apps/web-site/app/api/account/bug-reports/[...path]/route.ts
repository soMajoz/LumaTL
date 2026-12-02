import { NextRequest } from "next/server";
import { authenticatedAccountProxy } from "../../../../../lib/account-proxy";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

async function proxy(request: NextRequest, context: Context) {
  const { path } = await context.params;
  if (path.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) {
    return Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  return authenticatedAccountProxy(request, `/me/bug-reports/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`);
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
