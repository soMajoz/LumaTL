import { NextRequest, NextResponse } from "next/server";

const apiBase = (process.env.LUMATL_API_URL ?? process.env.NEXT_PUBLIC_LUMATL_API_URL ?? "http://127.0.0.1:4317").replace(/\/+$/, "");
const accessCookie = "lumatl_admin_access";
const refreshCookie = "lumatl_admin_refresh";
const secure = process.env.NODE_ENV === "production";
const staffRoles = new Set(["translator", "publisher", "reviewer", "moderator", "admin", "super_admin"]);

function originAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
      ?? request.headers.get("host")?.split(",")[0]?.trim();
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol = forwardedProto || request.nextUrl.protocol.replace(/:$/, "");
    return Boolean(
      host
      && parsed.host.toLowerCase() === host.toLowerCase()
      && parsed.protocol === `${protocol}:`
      && (!secure || protocol === "https"),
    );
  } catch {
    return false;
  }
}

function response(status: number, payload: unknown, requestId?: string | null): NextResponse {
  const result = NextResponse.json(payload, { status });
  result.headers.set("cache-control", "no-store");
  result.headers.set("referrer-policy", "no-referrer");
  if (requestId) result.headers.set("x-request-id", requestId);
  return result;
}

function setAccessCookie(result: NextResponse, value: string, maxAge = 15 * 60): void {
  result.cookies.set(accessCookie, value, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

function setRefreshCookie(result: NextResponse, value: string, maxAge = 30 * 24 * 60 * 60): void {
  result.cookies.set(refreshCookie, value, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api",
    maxAge,
  });
}

function clearSession(result: NextResponse): void {
  result.cookies.set(accessCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  result.cookies.set(refreshCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/api", maxAge: 0 });
}

export async function signIn(request: NextRequest): Promise<NextResponse> {
  if (!originAllowed(request)) return response(403, { error: "origin_not_allowed" });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return response(400, { error: "invalid_json" });
  }
  try {
    const upstream = await fetch(`${apiBase}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = await upstream.json().catch(() => ({ error: "account_service_unavailable" })) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: { roles?: string[] };
    };
    if (!upstream.ok) return response(upstream.status, result, upstream.headers.get("x-request-id"));
    if (!result.access_token || !result.refresh_token || !result.user) {
      return response(502, { error: "account_service_unavailable" });
    }
    if (!result.user.roles?.some((role) => staffRoles.has(role))) {
      await fetch(`${apiBase}/auth/logout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${result.access_token}`,
        },
        body: JSON.stringify({ refresh_token: result.refresh_token }),
        cache: "no-store",
      }).catch(() => undefined);
      return response(403, { error: "staff_role_required" }, upstream.headers.get("x-request-id"));
    }
    const reply = response(200, { user: result.user }, upstream.headers.get("x-request-id"));
    setAccessCookie(reply, result.access_token, Math.max(60, Math.min(900, result.expires_in ?? 900)));
    setRefreshCookie(reply, result.refresh_token);
    return reply;
  } catch {
    return response(503, { error: "account_service_unavailable" });
  }
}

export async function currentStaffSession(request: NextRequest): Promise<NextResponse> {
  let accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  if (!accessToken && !refreshToken) return response(401, { error: "authentication_required" });
  let refreshedToken: string | undefined;
  try {
    let upstream = await fetch(`${apiBase}/me`, {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
      cache: "no-store",
    });
    if (upstream.status === 401 && refreshToken) {
      const renewed = await fetch(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
      if (renewed.ok) {
        refreshedToken = (await renewed.json() as { access_token?: string }).access_token;
        if (refreshedToken) {
          accessToken = refreshedToken;
          upstream = await fetch(`${apiBase}/me`, {
            headers: { authorization: `Bearer ${accessToken}` },
            cache: "no-store",
          });
        }
      }
    }
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" })) as {
      roles?: string[];
      email?: string;
      id?: string;
    };
    if (!upstream.ok) {
      const reply = response(upstream.status, payload, upstream.headers.get("x-request-id"));
      if (upstream.status === 401) clearSession(reply);
      return reply;
    }
    if (!payload.roles?.some((role) => staffRoles.has(role))) {
      const reply = response(403, { error: "staff_role_required" }, upstream.headers.get("x-request-id"));
      clearSession(reply);
      return reply;
    }
    const reply = response(200, payload, upstream.headers.get("x-request-id"));
    if (refreshedToken) setAccessCookie(reply, refreshedToken);
    return reply;
  } catch {
    return response(503, { error: "account_service_unavailable" });
  }
}

export async function signOut(request: NextRequest): Promise<NextResponse> {
  if (!originAllowed(request)) return response(403, { error: "origin_not_allowed" });
  const accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  try {
    if (accessToken || refreshToken) {
      const upstream = await fetch(`${apiBase}/auth/logout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ ...(refreshToken ? { refresh_token: refreshToken } : {}) }),
        cache: "no-store",
      });
      if (upstream.status >= 500) return response(503, { error: "account_service_unavailable" });
    }
  } catch {
    return response(503, { error: "account_service_unavailable" });
  }
  const reply = response(200, { ok: true });
  clearSession(reply);
  return reply;
}

export async function proxyStaffApi(request: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = request.method.toUpperCase();
  const mutations = new Set(["POST", "PATCH", "PUT", "DELETE"]);
  if (!["GET", ...mutations].includes(method)) return response(405, { error: "method_not_allowed" });
  if (mutations.has(method) && !originAllowed(request)) return response(403, { error: "origin_not_allowed" });
  if (segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) {
    return response(404, { error: "not_found" });
  }

  const path = `/${segments.join("/")}`;
  const allowed = method === "GET"
    ? new Set([
      "/me",
      "/releases",
      "/approval-requests",
      "/admin/bug-reports",
      "/admin/notifications",
      "/admin/catalog",
      "/admin/audit-events",
      "/staff/catalog",
      "/release-archives",
      "/admin/users",
      "/admin/sources",
      "/staff/sources",
      "/chat/spaces",
      "/chat/threads",
    ]).has(path)
    || (method === "GET" && /^\/admin\/bug-reports\/[^/]+$/.test(path))
    || (method === "GET" && /^\/admin\/bug-reports\/[^/]+\/attachments\/[^/]+$/.test(path))
    || (method === "GET" && /^\/admin\/games\/[^/]+\/artwork\/(shared|spotlight|website|card|portrait)$/.test(path))
    : (method === "POST" && [
      "/admin/games",
      "/admin/users",
      "/admin/categories",
      "/admin/subscriptions/reconcile",
      "/chat/threads",
    ].includes(path))
      || (method === "POST" && /^\/admin\/bug-reports\/[^/]+\/(claim|messages)$/.test(path))
      || (method === "POST" && [
        /^\/chat\/threads\/[^/]+\/messages$/,
        /^\/admin\/users\/[^/]+\/resend-verification$/,
        /^\/approval-requests\/[^/]+\/decide$/,
        /^\/releases\/[^/]+\/actions$/,
        /^\/releases\/[^/]+\/artifact$/,
        /^\/release-archives\/[^/]+\/purge$/,
        /^\/games\/[^/]+\/releases$/,
        /^\/games\/[^/]+\/sources$/,
      ].some((pattern) => pattern.test(path)))
      || (method === "POST" && /^\/admin\/games\/[^/]+\/artwork\/(shared|spotlight|website|card|portrait)$/.test(path))
      || (method === "PATCH" && [
        /^\/admin\/categories\/[^/]+$/,
        /^\/admin\/games\/[^/]+\/status$/,
        /^\/admin\/games\/[^/]+\/categories$/,
        /^\/admin\/games\/[^/]+\/identity$/,
        /^\/admin\/games\/[^/]+\/metadata$/,
        /^\/admin\/games\/[^/]+\/artwork$/,
        /^\/admin\/users\/[^/]+\/active$/,
        /^\/admin\/users\/[^/]+\/roles\/[^/]+$/,
        /^\/admin\/users\/[^/]+\/title-scopes\/[^/]+$/,
        /^\/admin\/bug-reports\/[^/]+\/status$/,
        /^\/admin\/bug-reports\/[^/]+\/(assignment|archive)$/,
        /^\/sources\/[^/]+\/status$/,
      ].some((pattern) => pattern.test(path)))
    || (method === "DELETE" && (/^\/admin\/bug-reports\/[^/]+\/purge$/.test(path) || /^\/admin\/games\/[^/]+\/artwork\/(shared|spotlight|website|card|portrait)$/.test(path)));
  const chatMessagesRead = method === "GET" && /^\/chat\/threads\/[^/]+\/messages$/.test(path);
  const attachmentDownload = method === "GET" && /^\/admin\/bug-reports\/[^/]+\/attachments\/[^/]+$/.test(path);
  const artworkDownload = method === "GET" && /^\/admin\/games\/[^/]+\/artwork\/(shared|spotlight|website|card|portrait)$/.test(path);
  if (!allowed && !chatMessagesRead) return response(404, { error: "not_found" });

  const apiPath = `${path}${request.nextUrl.search}`;
  const accessCookieValue = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  const headers: Record<string, string> = {};
  if (accessCookieValue) headers.authorization = `Bearer ${accessCookieValue}`;
  const artifactUpload = method === "POST" && /^\/releases\/[^/]+\/artifact$/.test(path);
  const supportMessageWrite = method === "POST" && /^\/admin\/bug-reports\/[^/]+\/messages$/.test(path);
  const artworkUpload = method === "POST" && /^\/admin\/games\/[^/]+\/artwork\/(shared|spotlight|website|card|portrait)$/.test(path);
  let body: BodyInit | undefined;
  let renewedToken: string | undefined;
  if (mutations.has(method)) {
    const contentType = request.headers.get("content-type");
    if (!contentType) return response(415, { error: "content_type_not_supported" });
    const isMultipartSupportMessage = supportMessageWrite && Boolean(contentType?.toLowerCase().startsWith("multipart/form-data"));
    const isMultipartArtwork = artworkUpload && Boolean(contentType?.toLowerCase().startsWith("multipart/form-data"));
    if (!contentType?.toLowerCase().startsWith("application/json") && !isMultipartSupportMessage && !isMultipartArtwork) {
      return response(415, { error: "content_type_not_supported" });
    }
    headers["content-type"] = contentType;
    if (artifactUpload || isMultipartSupportMessage || isMultipartArtwork) {
      if (refreshToken) {
        try {
          const renewed = await fetch(`${apiBase}/auth/refresh`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ refresh_token: refreshToken }),
            cache: "no-store",
          });
          if (renewed.ok) {
            renewedToken = (await renewed.json() as { access_token?: string }).access_token;
            if (renewedToken) headers.authorization = `Bearer ${renewedToken}`;
          }
        } catch {
          return response(503, { error: "account_service_unavailable" });
        }
      }
      if (isMultipartSupportMessage || isMultipartArtwork) {
        try {
          body = new Uint8Array(await request.arrayBuffer());
        } catch {
          return response(400, { error: "invalid_request_body" });
        }
      } else {
        body = request.body ?? undefined;
      }
    } else {
      try {
        body = await request.text();
      } catch {
        return response(400, { error: "invalid_request_body" });
      }
    }
  }
  const send = (token?: string) => fetch(`${apiBase}${apiPath}`, {
    method,
    headers: token ? { ...headers, authorization: `Bearer ${token}` } : headers,
    ...(body === undefined ? {} : { body }),
    ...(artifactUpload && body !== undefined ? { duplex: "half" } as RequestInit & { duplex: "half" } : {}),
    cache: "no-store",
  });

  try {
    let upstream = await send();
    if (upstream.status === 401 && refreshToken && !artifactUpload) {
      const renewed = await fetch(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
      if (renewed.ok) {
        renewedToken = (await renewed.json() as { access_token?: string }).access_token;
        if (renewedToken) upstream = await send(renewedToken);
      }
    }
    if ((attachmentDownload || artworkDownload) && upstream.ok) {
      const replyHeaders = new Headers({
        "cache-control": "private, no-store",
        ...(attachmentDownload ? { "content-disposition": upstream.headers.get("content-disposition") ?? "attachment" } : {}),
        "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      const requestId = upstream.headers.get("x-request-id");
      if (requestId) replyHeaders.set("x-request-id", requestId);
      const reply = new NextResponse(upstream.body, { status: upstream.status, headers: replyHeaders });
      if (renewedToken) setAccessCookie(reply, renewedToken);
      return reply;
    }
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" }));
    const reply = response(upstream.status, payload, upstream.headers.get("x-request-id"));
    if (renewedToken) setAccessCookie(reply, renewedToken);
    if (upstream.status === 401) clearSession(reply);
    return reply;
  } catch {
    return response(503, { error: "account_service_unavailable" });
  }
}
