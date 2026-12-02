import { NextRequest, NextResponse } from "next/server";

const apiBase = (process.env.LUMATL_API_URL ?? "http://127.0.0.1:4317").replace(/\/+$/, "");
const accessCookie = "lumatl_access";
const refreshCookie = "lumatl_refresh";
const secure = process.env.NODE_ENV === "production";
const publicGameVersions: Record<string, string> = { "game-the-fixer": "7.5.3" };
const editorialGameDetails: Record<string, {
  author: string;
  description: string;
  genres: string[];
  cover_url: string;
  content_label: string;
  official_url: string;
}> = {
  "game-the-fixer": {
    author: "Sam_Tail",
    description: "Взрослая сюжетная визуальная новелла с элементами симулятора жизни. Исследуйте Бластон, решайте проблемы влиятельных групп и определяйте собственный путь.",
    genres: ["Визуальная новелла", "Симулятор жизни", "Сюжетная игра"],
    cover_url: "/assets/the-fixer-main-menu.webp",
    content_label: "ВЗРОСЛЫЙ КОНТЕНТ",
    official_url: "https://sam-tail.itch.io/the-fixer",
  },
};

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    ?? request.headers.get("host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProto || request.nextUrl.protocol.replace(/:$/, "");
  if (!host || parsed.host.toLowerCase() !== host.toLowerCase()) return false;
  if (secure && protocol !== "https") return false;
  return parsed.protocol === `${protocol}:`;
}

function errorResponse(status: number, body: unknown, requestId?: string | null): NextResponse {
  const response = NextResponse.json(body, { status });
  if (requestId) response.headers.set("x-request-id", requestId);
  response.headers.set("cache-control", "no-store");
  response.headers.set("referrer-policy", "no-referrer");
  return response;
}

export async function publicAccountRequest(request: NextRequest, apiPath: string): Promise<NextResponse> {
  if (!isSameOrigin(request)) return errorResponse(403, { error: "origin_not_allowed" });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, { error: "invalid_json" });
  }
  try {
    const upstream = await fetch(`${apiBase}${apiPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" }));
    return errorResponse(upstream.status, payload, upstream.headers.get("x-request-id"));
  } catch {
    return errorResponse(503, { error: "account_service_unavailable" });
  }
}

export async function publicCatalogRequest(): Promise<NextResponse> {
  try {
    const upstream = await fetch(`${apiBase}/catalog/public`, { cache: "no-store" });
    const payload = await upstream.json().catch(() => null) as { games?: Array<Record<string, unknown>> } | null;
    if (!upstream.ok) return errorResponse(upstream.status, payload ?? { error: "catalog_unavailable" }, upstream.headers.get("x-request-id"));
    if (!payload || !Array.isArray(payload.games)) return errorResponse(502, { error: "catalog_unavailable" });

    const games = await Promise.all(payload.games.map(async (game) => {
      if (typeof game.id !== "string") return game;
      const editorial = editorialGameDetails[game.id];
      const enrichedGame = editorial ? {
        ...game,
        author: typeof game.author === "string" && game.author.trim() ? game.author : editorial.author,
        description: typeof game.description === "string" && game.description.trim() ? game.description : editorial.description,
        genres: Array.isArray(game.genres) && game.genres.length ? game.genres : editorial.genres,
        cover_url: editorial.cover_url,
        content_label: editorial.content_label,
        official_url: editorial.official_url,
      } : game;
      const gameVersion = publicGameVersions[game.id];
      if (!gameVersion) return enrichedGame;
      try {
        const releaseResponse = await fetch(`${apiBase}/games/${encodeURIComponent(game.id)}/translation?version=${encodeURIComponent(gameVersion)}`, { cache: "no-store" });
        if (!releaseResponse.ok) return enrichedGame;
        const releasePayload = await releaseResponse.json() as {
          selection?: {
            release?: {
              status?: string;
              translation_version?: string;
              tier?: string;
              compatibility?: { kind?: string; game_version?: string };
            } | null;
          };
        };
        const release = releasePayload.selection?.release;
        if (
          release?.status !== "published"
          || !release.translation_version
          || release.compatibility?.kind !== "exact"
          || release.compatibility.game_version !== gameVersion
        ) return enrichedGame;
        return {
          ...enrichedGame,
          translation_version: release.translation_version,
          latest_release: {
            game_version: gameVersion,
            translation_version: release.translation_version,
            tier: release.tier ?? "free",
          },
        };
      } catch {
        return enrichedGame;
      }
    }));

    return errorResponse(upstream.status, { ...payload, games }, upstream.headers.get("x-request-id"));
  } catch {
    return errorResponse(503, { error: "catalog_unavailable" });
  }
}

export async function publicGameArtworkRequest(gameId: string, assetKind: string, version: string | null, ifNoneMatch: string | null): Promise<NextResponse> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(gameId) || !["shared", "spotlight", "website", "card", "portrait"].includes(assetKind)) {
    return NextResponse.json({ error: "game_artwork_not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  const versionQuery = version && /^[a-f0-9]{64}$/i.test(version) ? `?v=${encodeURIComponent(version)}` : "";
  try {
    const upstream = await fetch(`${apiBase}/games/${encodeURIComponent(gameId)}/artwork/${assetKind}${versionQuery}`, {
      headers: ifNoneMatch ? { "if-none-match": ifNoneMatch } : undefined,
      cache: "no-store",
    });
    const headers = new Headers();
    for (const header of ["content-type", "cache-control", "etag", "x-content-type-options"]) {
      const value = upstream.headers.get(header);
      if (value) headers.set(header, value);
    }
    if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
    if (!headers.has("x-content-type-options")) headers.set("x-content-type-options", "nosniff");
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ error: "game_artwork_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

export async function loginRequest(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return errorResponse(403, { error: "origin_not_allowed" });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, { error: "invalid_json" });
  }
  try {
    const upstream = await fetch(`${apiBase}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" }));
    if (!upstream.ok) return errorResponse(upstream.status, payload, upstream.headers.get("x-request-id"));
    const credentials = payload as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
      user: unknown;
    };
    if (!credentials.access_token || !credentials.refresh_token || !credentials.user) {
      return errorResponse(502, { error: "account_service_unavailable" });
    }
    const response = errorResponse(200, { user: credentials.user }, upstream.headers.get("x-request-id"));
    response.cookies.set(accessCookie, credentials.access_token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: Math.max(60, Math.min(900, credentials.expires_in)),
    });
    response.cookies.set(refreshCookie, credentials.refresh_token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/api",
      maxAge: 30 * 24 * 60 * 60,
    });
    return response;
  } catch {
    return errorResponse(503, { error: "account_service_unavailable" });
  }
}

export async function logoutRequest(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return errorResponse(403, { error: "origin_not_allowed" });
  const accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  if (accessToken || refreshToken) {
    try {
      const upstream = await fetch(`${apiBase}/auth/logout`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ ...(refreshToken ? { refresh_token: refreshToken } : {}) }),
        cache: "no-store",
      });
      if (upstream.status >= 500) {
        return errorResponse(503, { error: "account_service_unavailable" }, upstream.headers.get("x-request-id"));
      }
    } catch {
      return errorResponse(503, { error: "account_service_unavailable" });
    }
  }
  const response = errorResponse(200, { ok: true });
  response.cookies.set(accessCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  response.cookies.set(refreshCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/api", maxAge: 0 });
  return response;
}

export async function currentSessionRequest(request: NextRequest): Promise<NextResponse> {
  if (!request.cookies.get(accessCookie)?.value && !request.cookies.get(refreshCookie)?.value) {
    return NextResponse.json({ user: null }, { headers: { "cache-control": "no-store" } });
  }
  const upstream = await authenticatedAccountRequest(request, "/me", "GET");
  if (!upstream.ok) {
    return NextResponse.json({ user: null }, { headers: { "cache-control": "no-store" } });
  }
  const payload = await upstream.json().catch(() => null);
  return NextResponse.json({ user: payload }, { headers: { "cache-control": "no-store" } });
}

export async function authenticatedAccountRequest(
  request: NextRequest,
  apiPath: string,
  method: "GET" | "POST",
  body?: unknown,
): Promise<NextResponse> {
  if (method === "POST" && !isSameOrigin(request)) return errorResponse(403, { error: "origin_not_allowed" });
  let accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  const send = () => fetch(`${apiBase}${apiPath}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });

  try {
    let upstream = await send();
    let refreshedToken: string | undefined;
    if (upstream.status === 401 && refreshToken) {
      const refreshResponse = await fetch(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
      if (refreshResponse.ok) {
        refreshedToken = (await refreshResponse.json() as { access_token?: string }).access_token;
        if (refreshedToken) {
          accessToken = refreshedToken;
          headers.authorization = `Bearer ${refreshedToken}`;
          upstream = await send();
        }
      }
    }
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" }));
    const response = errorResponse(upstream.status, payload, upstream.headers.get("x-request-id"));
    if (refreshedToken) {
      response.cookies.set(accessCookie, refreshedToken, {
        httpOnly: true,
        secure,
        sameSite: "lax",
        path: "/",
        maxAge: 15 * 60,
      });
    }
    return response;
  } catch {
    return errorResponse(503, { error: "account_service_unavailable" });
  }
}

export async function authenticatedAccountProxy(request: NextRequest, apiPath: string): Promise<NextResponse> {
  const method = request.method.toUpperCase();
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) return errorResponse(405, { error: "method_not_allowed" });
  if (method !== "GET" && !isSameOrigin(request)) return errorResponse(403, { error: "origin_not_allowed" });

  let accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const contentType = request.headers.get("content-type");
  if (contentType && method !== "GET") headers["content-type"] = contentType;
  let body: ArrayBuffer | undefined;
  if (method !== "GET") {
    try {
      body = await request.arrayBuffer();
    } catch {
      return errorResponse(400, { error: "invalid_request_body" });
    }
  }
  const send = () => fetch(`${apiBase}${apiPath}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
    cache: "no-store",
  });

  try {
    let upstream = await send();
    let renewedToken: string | undefined;
    if (upstream.status === 401 && refreshToken) {
      const refreshResponse = await fetch(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
      if (refreshResponse.ok) {
        renewedToken = (await refreshResponse.json() as { access_token?: string }).access_token;
        if (renewedToken) {
          accessToken = renewedToken;
          headers.authorization = `Bearer ${renewedToken}`;
          upstream = await send();
        }
      }
    }

    const contentDisposition = upstream.headers.get("content-disposition");
    if (contentDisposition && upstream.ok) {
      const resultHeaders = new Headers({
        "cache-control": "private, no-store",
        "content-disposition": contentDisposition,
        "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      const requestId = upstream.headers.get("x-request-id");
      if (requestId) resultHeaders.set("x-request-id", requestId);
      const result = new NextResponse(upstream.body, { status: upstream.status, headers: resultHeaders });
      if (renewedToken) result.cookies.set(accessCookie, renewedToken, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 15 * 60 });
      return result;
    }
    const payload = await upstream.json().catch(() => ({ error: "account_service_unavailable" }));
    const result = errorResponse(upstream.status, payload, upstream.headers.get("x-request-id"));
    if (renewedToken) result.cookies.set(accessCookie, renewedToken, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 15 * 60 });
    if (upstream.status === 401) {
      result.cookies.set(accessCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
      result.cookies.set(refreshCookie, "", { httpOnly: true, secure, sameSite: "lax", path: "/api", maxAge: 0 });
    }
    return result;
  } catch {
    return errorResponse(503, { error: "account_service_unavailable" });
  }
}
