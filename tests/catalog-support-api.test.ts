import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

async function login(email: string, password: string, fingerprint: string): Promise<{ access_token: string; device: { id: string } }> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Support QA", device_fingerprint: fingerprint },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("catalog, sources, reports, and chat API", () => {
  afterAll(async () => {
    await app.close();
  });

  it("serves taxonomy and approved sources without a launcher release", async () => {
    const taxonomy = await app.inject({ method: "GET", url: "/catalog/taxonomy" });
    expect(taxonomy.statusCode).toBe(200);
    expect(taxonomy.json().categories).toEqual(expect.arrayContaining([expect.objectContaining({ slug: "narrative" })]));

    const sources = await app.inject({ method: "GET", url: "/games/game-aurora/sources" });
    expect(sources.statusCode).toBe(200);
    expect(sources.json().sources).toEqual([expect.objectContaining({ id: "source-aurora-official", status: "approved" })]);
  });

  it("filters the dynamic catalog by the signed-in account tier", async () => {
    const publicCatalog = await app.inject({ method: "GET", url: "/catalog" });
    expect(publicCatalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-aurora" })]));
    expect(publicCatalog.json().games).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-afterlight" })]));

    const vip = await login("demo@lumatl.local", "demo-password", "catalog-vip-device");
    const vipCatalog = await app.inject({ method: "GET", url: "/catalog", headers: { authorization: `Bearer ${vip.access_token}` } });
    expect(vipCatalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-afterlight" })]));
    expect(vipCatalog.json().games).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-velvet" })]));

    const premium = await login("admin@lumatl.local", "admin-password", "catalog-premium-device");
    const premiumCatalog = await app.inject({ method: "GET", url: "/catalog", headers: { authorization: `Bearer ${premium.access_token}` } });
    expect(premiumCatalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-velvet" })]));
  });

  it("does not expose a title detail above the signed-in account tier", async () => {
    const publicDetail = await app.inject({ method: "GET", url: "/games/game-velvet" });
    expect(publicDetail.statusCode).toBe(404);

    const premium = await login("admin@lumatl.local", "admin-password", "detail-premium-device");
    const premiumDetail = await app.inject({
      method: "GET",
      url: "/games/game-velvet",
      headers: { authorization: `Bearer ${premium.access_token}` },
    });
    expect(premiumDetail.statusCode).toBe(200);
    expect(premiumDetail.json().game).toMatchObject({ id: "game-velvet" });
  });

  it("keeps publisher source proposals pending until an admin approves them", async () => {
    const publisher = await login("publisher@lumatl.local", "publisher-password", "publisher-source-device");
    const proposed = await app.inject({
      method: "POST",
      url: "/games/game-aurora/sources",
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { type: "publisher", display_name: "Publisher page", url: "https://publisher.example/aurora" },
    });
    expect(proposed.statusCode).toBe(201);
    expect(proposed.json().source.status).toBe("pending");

    const publisherSources = await app.inject({
      method: "GET",
      url: "/staff/sources",
      headers: { authorization: `Bearer ${publisher.access_token}` },
    });
    expect(publisherSources.statusCode).toBe(200);
    expect(publisherSources.json().sources).toEqual(expect.arrayContaining([expect.objectContaining({ id: proposed.json().source.id, status: "pending" })]));

    const hidden = await app.inject({ method: "GET", url: "/games/game-aurora/sources" });
    expect(hidden.json().sources).not.toEqual(expect.arrayContaining([expect.objectContaining({ display_name: "Publisher page" })]));

    const admin = await login("admin@lumatl.local", "admin-password", "admin-source-device");
    const adminSources = await app.inject({
      method: "GET",
      url: "/admin/sources",
      headers: { authorization: `Bearer ${admin.access_token}` },
    });
    expect(adminSources.statusCode).toBe(200);
    expect(adminSources.json().sources).toEqual(expect.arrayContaining([expect.objectContaining({ id: proposed.json().source.id, status: "pending" })]));
    const approved = await app.inject({
      method: "PATCH",
      url: `/sources/${proposed.json().source.id}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "approved" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().source.status).toBe("approved");
  });

  it("allows a title-scoped translator to propose a source for admin approval", async () => {
    const translator = await login("translator@lumatl.local", "translator-password", "translator-source-device");
    const proposed = await app.inject({
      method: "POST",
      url: "/games/game-aurora/sources",
      headers: { authorization: `Bearer ${translator.access_token}` },
      payload: { type: "project", display_name: "Translation project", url: "https://translator.example/aurora" },
    });
    expect(proposed.statusCode).toBe(201);
    expect(proposed.json().source).toMatchObject({ display_name: "Translation project", status: "pending" });
  });

  it("lets admins add a category and publish a catalog entry without a launcher update", async () => {
    const admin = await login("admin@lumatl.local", "admin-password", "catalog-admin-device");
    const initialAdminCatalog = await app.inject({ method: "GET", url: "/admin/catalog", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(initialAdminCatalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({
      id: "game-aurora",
      category_ids: expect.arrayContaining(["category-drama", "category-mystery"]),
    })]));
    const category = await app.inject({
      method: "POST",
      url: "/admin/categories",
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { slug: "interactive-fiction", name: "Interactive fiction", sort_order: 70 },
    });
    expect(category.statusCode).toBe(201);
    const game = await app.inject({
      method: "POST",
      url: "/admin/games",
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: {
        slug: "new-dynamic-title",
        title: "New Dynamic Title",
        author: "Dynamic Studio",
        description: "A title created through the catalog API.",
        engine: "renpy",
        subscription_tier: "free",
        category_ids: [category.json().category.id],
      },
    });
    expect(game.statusCode).toBe(201);
    expect(game.json().game).toMatchObject({
      status: "draft",
      author: "Dynamic Studio",
      description: "A title created through the catalog API.",
    });
    const categoryAssignments = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/categories`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { category_ids: [] },
    });
    expect(categoryAssignments.statusCode).toBe(200);
    expect(categoryAssignments.json().game.category_ids).toEqual([]);
    const categoryReassigned = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/categories`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { category_ids: [category.json().category.id] },
    });
    expect(categoryReassigned.json().game.category_ids).toEqual([category.json().category.id]);
    const categoryUpdated = await app.inject({
      method: "PATCH",
      url: `/admin/categories/${category.json().category.id}`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { name: "Interactive fiction", sort_order: 70, active: true },
    });
    expect(categoryUpdated.statusCode).toBe(200);
    const adminCatalog = await app.inject({ method: "GET", url: "/admin/catalog", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminCatalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({ id: game.json().game.id, category_ids: [category.json().category.id] })]));
    expect((await app.inject({ method: "GET", url: "/admin/audit-events?limit=20", headers: { authorization: `Bearer ${admin.access_token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/admin/audit-events?limit=201", headers: { authorization: `Bearer ${admin.access_token}` } })).statusCode).toBe(400);
    const metadata = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/metadata`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { title: "Corrected Dynamic Title", author: "Updated Studio", description: "The authoritative updated description.", cover_url: "https://cdn.example.test/new-title.webp" },
    });
    expect(metadata.statusCode).toBe(200);
    expect(metadata.json().game).toMatchObject({
      title: "Corrected Dynamic Title",
      author: "Updated Studio",
      description: "The authoritative updated description.",
      cover_url: "https://cdn.example.test/new-title.webp",
    });
    const invalidCover = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/metadata`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { cover_url: "http://example.test/insecure.webp" },
    });
    expect(invalidCover.statusCode).toBe(400);
    const rejectedWithoutIdentity = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "published" },
    });
    expect(rejectedWithoutIdentity.statusCode).toBe(409);
    const identity = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/identity`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { identity_rules: { executable_names: ["NewDynamic.exe"], required_files: ["game/identity.marker"] } },
    });
    expect(identity.statusCode).toBe(200);
    const published = await app.inject({
      method: "PATCH",
      url: `/admin/games/${game.json().game.id}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "published" },
    });
    expect(published.statusCode).toBe(200);
    const catalog = await app.inject({ method: "GET", url: "/catalog" });
    expect(catalog.json().games).toEqual(expect.arrayContaining([expect.objectContaining({
      slug: "new-dynamic-title",
      title: "Corrected Dynamic Title",
      author: "Updated Studio",
      description: "The authoritative updated description.",
      cover_url: "https://cdn.example.test/new-title.webp",
      genres: ["Interactive fiction"],
    })]));
    const taxonomy = await app.inject({ method: "GET", url: "/catalog/taxonomy" });
    expect(taxonomy.json().categories).toEqual(expect.arrayContaining([expect.objectContaining({ slug: "interactive-fiction" })]));
  });

  it("lets the super-admin manage partner roles and title scopes", async () => {
    const superAdmin = await login("superadmin@lumatl.local", "superadmin-password", "partner-admin-device");
    const grantedRole = await app.inject({
      method: "PATCH",
      url: "/admin/users/translator-aurora/roles/reviewer",
      headers: { authorization: `Bearer ${superAdmin.access_token}` },
      payload: { enabled: true },
    });
    expect(grantedRole.statusCode).toBe(200);
    expect(grantedRole.json().user.roles).toContain("reviewer");

    const grantedScope = await app.inject({
      method: "PATCH",
      url: "/admin/users/translator-aurora/title-scopes/game-afterlight",
      headers: { authorization: `Bearer ${superAdmin.access_token}` },
      payload: { role: "translator", enabled: true },
    });
    expect(grantedScope.statusCode).toBe(200);
    expect(grantedScope.json().user.assigned_game_ids).toContain("game-afterlight");

    const users = await app.inject({ method: "GET", url: "/admin/users", headers: { authorization: `Bearer ${superAdmin.access_token}` } });
    expect(users.statusCode).toBe(200);
    expect(users.json().users).toEqual(expect.arrayContaining([expect.objectContaining({ id: "translator-aurora", assigned_game_ids: expect.arrayContaining(["game-afterlight"]) })]));
  });

  it("creates an exact-version bug report and routes staff notifications", async () => {
    const user = await login("demo@lumatl.local", "demo-password", "bug-device");
    const response = await app.inject({
      method: "POST",
      url: "/bug-reports",
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: {
        game_id: "game-aurora",
        game_version: "3",
        release_id: "aurora-v3-latest",
        title: "Не найден перевод",
        description: "One menu item is still English.",
        diagnostic_consent: false,
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ report: { status: "new", game_version: "3", release_id: "aurora-v3-latest" }, notifications_created: 2 });

    const publisher = await login("publisher@lumatl.local", "publisher-password", "bug-publisher-device");
    const notifications = await app.inject({ method: "GET", url: "/notifications", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(notifications.json().notifications).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "bug_report" })]));
    const reportId = response.json().report.id as string;
    const invalidReleaseTransition = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { status: "released", resolution_release_id: "aurora-v3-latest" },
    });
    expect(invalidReleaseTransition.statusCode).toBe(409);

    const customerCannotUpdate = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: { status: "triaged" },
    });
    expect(customerCannotUpdate.statusCode).toBe(403);

    const triaged = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { status: "triaged" },
    });
    expect(triaged.statusCode).toBe(200);
    const inProgress = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { status: "in_progress" },
    });
    expect(inProgress.statusCode).toBe(200);
    const fixed = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { status: "fixed" },
    });
    expect(fixed.statusCode).toBe(200);

    const admin = await login("admin@lumatl.local", "admin-password", "bug-admin-device");
    const adminReports = await app.inject({ method: "GET", url: "/admin/bug-reports", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminReports.json().bug_reports).toEqual(expect.arrayContaining([expect.objectContaining({ id: response.json().report.id })]));
    const adminNotifications = await app.inject({ method: "GET", url: "/admin/notifications", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminNotifications.json().notifications).toEqual(expect.arrayContaining([expect.objectContaining({ report_id: response.json().report.id })]));
    const archivedFixed = await app.inject({ method: "PATCH", url: `/admin/bug-reports/${reportId}/archive`, headers: { authorization: `Bearer ${admin.access_token}` }, payload: { archived: true } });
    expect(archivedFixed.statusCode).toBe(200);
    const restoredFixed = await app.inject({ method: "PATCH", url: `/admin/bug-reports/${reportId}/archive`, headers: { authorization: `Bearer ${admin.access_token}` }, payload: { archived: false } });
    expect(restoredFixed.statusCode).toBe(200);
    expect(restoredFixed.json().report.archived_at).toBeUndefined();
    const mismatchedRelease = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "released", resolution_release_id: "aurora-v212" },
    });
    expect(mismatchedRelease.statusCode).toBe(409);

    const released = await app.inject({
      method: "PATCH",
      url: `/admin/bug-reports/${reportId}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "released", resolution_release_id: "aurora-v3-latest" },
    });
    expect(released.statusCode).toBe(200);
    expect(released.json().report).toMatchObject({ status: "released", resolution_release_id: "aurora-v3-latest", archived_at: expect.any(String), archived_by_user_id: "user-admin" });
    const openQueueAfterRelease = await app.inject({ method: "GET", url: "/admin/bug-reports", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(openQueueAfterRelease.json().bug_reports).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: reportId })]));
    const archivedQueue = await app.inject({ method: "GET", url: "/admin/bug-reports?include_archived=true", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(archivedQueue.json().bug_reports).toEqual(expect.arrayContaining([expect.objectContaining({ id: reportId, archived_by_user_id: "user-admin" })]));
    const terminalRestore = await app.inject({ method: "PATCH", url: `/admin/bug-reports/${reportId}/archive`, headers: { authorization: `Bearer ${admin.access_token}` }, payload: { archived: false } });
    expect(terminalRestore.statusCode).toBe(409);
  });

  it("keeps staff notes private and reopens a request when its author replies", async () => {
    const user = await login("demo@lumatl.local", "demo-password", "private-support-customer");
    const publisher = await login("publisher@lumatl.local", "publisher-password", "private-support-publisher");
    const created = await app.inject({
      method: "POST", url: "/bug-reports", headers: { authorization: `Bearer ${user.access_token}` },
      payload: { game_id: "game-aurora", game_version: "3", release_id: "aurora-v3-latest", title: "Ошибка перевода", description: "Private conversation sample", diagnostic_consent: false },
    });
    expect(created.statusCode).toBe(201);
    const reportId = created.json().report.id as string;
    expect(created.json().report.category).toBe("translation_error");

    const claim = await app.inject({ method: "POST", url: `/admin/bug-reports/${reportId}/claim`, headers: { authorization: `Bearer ${publisher.access_token}` }, payload: {} });
    expect(claim.statusCode).toBe(200);
    expect(claim.json().report).toMatchObject({ status: "in_progress", assigned_user_id: "user-publisher" });

    const internal = await app.inject({
      method: "POST", url: `/admin/bug-reports/${reportId}/messages`, headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { visibility: "internal", description: "Only staff can see this note." },
    });
    expect(internal.statusCode).toBe(201);
    const userViewAfterNote = await app.inject({ method: "GET", url: `/me/bug-reports/${reportId}`, headers: { authorization: `Bearer ${user.access_token}` } });
    expect(JSON.stringify(userViewAfterNote.json())).not.toContain("Only staff can see this note.");

    const needsInfo = await app.inject({ method: "PATCH", url: `/admin/bug-reports/${reportId}/status`, headers: { authorization: `Bearer ${publisher.access_token}` }, payload: { status: "needs_info" } });
    expect(needsInfo.statusCode).toBe(200);
    const customerReply = await app.inject({
      method: "POST", url: `/me/bug-reports/${reportId}/messages`, headers: { authorization: `Bearer ${user.access_token}` },
      payload: { description: "Here is the requested detail." },
    });
    expect(customerReply.statusCode).toBe(201);
    expect(customerReply.json().report.status).toBe("triaged");

    const staffView = await app.inject({ method: "GET", url: `/admin/bug-reports/${reportId}`, headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(staffView.json().messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ visibility: "internal", body: "Only staff can see this note." }),
      expect.objectContaining({ visibility: "public", body: "Here is the requested detail." }),
    ]));
    const customerView = await app.inject({ method: "GET", url: `/me/bug-reports/${reportId}`, headers: { authorization: `Bearer ${user.access_token}` } });
    expect(customerView.json().messages).toEqual([expect.objectContaining({ visibility: "public", body: "Here is the requested detail." })]);
    expect((await app.inject({ method: "GET", url: "/me/bug-reports/another-users-ticket", headers: { authorization: `Bearer ${user.access_token}` } })).statusCode).toBe(404);
  });

  it("exposes only the chat spaces allowed by the account role", async () => {
    const user = await login("demo@lumatl.local", "demo-password", "chat-user-device");
    const userSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${user.access_token}` } });
    expect(userSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["users"]);

    const admin = await login("admin@lumatl.local", "admin-password", "chat-admin-device");
    const adminSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["administration", "publishers", "users", "moderation"]);

    const thread = await app.inject({
      method: "POST",
      url: "/chat/threads",
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: { space: "users", visibility: "public", game_id: "game-aurora" },
    });
    expect(thread.statusCode).toBe(201);
    const message = await app.inject({
      method: "POST",
      url: `/chat/threads/${thread.json().thread.id}/messages`,
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: { body: "Is this line supposed to be translated?" },
    });
    expect(message.statusCode).toBe(201);

    const publisher = await login("publisher@lumatl.local", "publisher-password", "chat-publisher-device");
    const publisherSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(publisherSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["publishers", "users"]);
    const publisherThreads = await app.inject({ method: "GET", url: "/chat/threads?space=users", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(publisherThreads.json().threads).toEqual(expect.arrayContaining([expect.objectContaining({ id: thread.json().thread.id })]));
    const messages = await app.inject({ method: "GET", url: `/chat/threads/${thread.json().thread.id}/messages`, headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(messages.json().messages).toEqual(expect.arrayContaining([expect.objectContaining({ body: "Is this line supposed to be translated?" })]));
  });
});
