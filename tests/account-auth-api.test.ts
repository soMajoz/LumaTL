import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";
import { testAccountMailMessages } from "../apps/api-server/src/mailer";

type Credentials = {
  access_token: string;
  refresh_token: string;
  device: { id: string };
};

async function register(email: string, password = "correct-horse-battery"): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email, password },
  });
  expect(response.statusCode).toBe(202);
  expect(response.json()).toEqual({ ok: true });
  expect(response.body).not.toContain(email);
  expect(response.body).not.toContain("token");
}

async function login(email: string, password: string, fingerprint = randomUUID()) {
  return app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Browser cabinet", device_fingerprint: fingerprint },
  });
}

async function createProviderToken(credentials: Credentials): Promise<{ sessionId: string; providerToken: string }> {
  const fingerprint = `game-fingerprint-${randomUUID()}`;
  const nativeHeaders = {
    authorization: `Bearer ${credentials.access_token}`,
    "x-lumatl-native": "1",
  };
  const installation = await app.inject({
    method: "POST",
    url: "/games/game-aurora/installations",
    headers: nativeHeaders,
    payload: {
      device_id: credentials.device.id,
      path: "C:\\Games\\Aurora",
      executable_path: "C:\\Games\\Aurora\\Aurora.exe",
      detected_version: "2.1.2",
      fingerprint,
    },
  });
  expect(installation.statusCode).toBe(201);
  const launched = await app.inject({
    method: "POST",
    url: "/launch-sessions",
    headers: nativeHeaders,
    payload: {
      game_id: "game-aurora",
      game_version: "2.1.2",
      device_id: credentials.device.id,
      fingerprint,
      installation_id: installation.json().installation.id,
    },
  });
  expect(launched.statusCode).toBe(201);
  const sessionId = launched.json().session.id as string;
  const grant = await app.inject({
    method: "POST",
    url: `/launch-sessions/${sessionId}/provider-grant`,
    headers: nativeHeaders,
    payload: {},
  });
  expect(grant.statusCode).toBe(200);
  return { sessionId, providerToken: grant.json().provider_session_token as string };
}

async function sendProviderHeartbeat(sessionId: string, providerToken: string) {
  return app.inject({
    method: "POST",
    url: `/launch-sessions/${sessionId}/events`,
    headers: { "x-lumatl-provider-token": providerToken },
    payload: { stage: "heartbeat", details: {} },
  });
}

describe("public account registration and security", () => {
  beforeEach(() => {
    testAccountMailMessages.splice(0);
  });

  afterAll(async () => {
    await app.close();
  });

  it("verifies email before login, exposes a privacy-safe cabinet, and allows revocation", async () => {
    const email = `registration-${randomUUID()}@example.test`;
    const password = "correct-horse-battery";
    await register(email, password);

    expect(testAccountMailMessages).toHaveLength(1);
    expect(testAccountMailMessages[0]).toMatchObject({ to: email, kind: "verify" });
    expect(testAccountMailMessages[0].token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await login(email, password)).statusCode).toBe(401);

    const invalid = await app.inject({ method: "POST", url: "/auth/verify-email", payload: { token: "not-a-token" } });
    expect(invalid.statusCode).toBe(400);

    const verified = await app.inject({
      method: "POST",
      url: "/auth/verify-email",
      payload: { token: testAccountMailMessages[0].token },
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toEqual({ ok: true });
    expect((await app.inject({
      method: "POST",
      url: "/auth/verify-email",
      payload: { token: testAccountMailMessages[0].token },
    })).statusCode).toBe(400);

    const signedIn = await login(email, password, `account-device-${randomUUID()}`);
    expect(signedIn.statusCode).toBe(200);
    const credentials = signedIn.json() as Credentials;
    const cabinet = await app.inject({
      method: "GET",
      url: "/me/cabinet",
      headers: { authorization: `Bearer ${credentials.access_token}` },
    });
    expect(cabinet.statusCode).toBe(200);
    expect(cabinet.json()).toMatchObject({
      profile: { email, email_verified: true, roles: ["customer"] },
      subscription: { tier: "free", status: "active" },
      devices: [{ id: credentials.device.id, name: "Browser cabinet" }],
    });
    expect(cabinet.body).not.toContain("fingerprint");
    expect(cabinet.body).not.toContain("executable_path");

    const dashboardAdmin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "admin@lumatl.local",
        password: "admin-password",
        device_name: "Account admin",
        device_fingerprint: `account-admin-${randomUUID()}`,
      },
    });
    expect(dashboardAdmin.statusCode).toBe(200);
    const adminToken = dashboardAdmin.json().access_token as string;
    const selfSuspend = await app.inject({ method: "PATCH", url: "/admin/users/user-admin/active", headers: { authorization: `Bearer ${adminToken}` }, payload: { active: false } });
    expect(selfSuspend.statusCode).toBe(409);
    const lastSuperAdminSuspend = await app.inject({ method: "PATCH", url: "/admin/users/user-super-admin/active", headers: { authorization: `Bearer ${adminToken}` }, payload: { active: false } });
    expect(lastSuperAdminSuspend.statusCode).toBe(409);
    const superAdminLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "superadmin@lumatl.local",
        password: "superadmin-password",
        device_name: "Account role safety",
        device_fingerprint: `account-super-admin-${randomUUID()}`,
      },
    });
    expect(superAdminLogin.statusCode).toBe(200);
    const superAdminToken = superAdminLogin.json().access_token as string;
    const lastSuperAdminRoleRevoke = await app.inject({
      method: "PATCH",
      url: "/admin/users/user-super-admin/roles/super_admin",
      headers: { authorization: `Bearer ${superAdminToken}` },
      payload: { enabled: false },
    });
    expect(lastSuperAdminRoleRevoke.statusCode).toBe(409);
    expect(lastSuperAdminRoleRevoke.json()).toEqual({ error: "cannot_revoke_last_super_admin" });
    const publicAdminCatalog = await app.inject({
      method: "GET",
      url: "/admin/catalog",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(publicAdminCatalog.statusCode).toBe(200);
    const disallowedCustomerInvite = await app.inject({
      method: "POST",
      url: "/admin/users",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { email: `customer-invite-${randomUUID()}@example.test`, role: "customer" },
    });
    expect(disallowedCustomerInvite.statusCode).toBe(400);
    const disallowedPaidInvite = await app.inject({
      method: "POST",
      url: "/admin/users",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { email: `paid-invite-${randomUUID()}@example.test`, role: "reviewer", subscription_tier: "vip" },
    });
    expect(disallowedPaidInvite.statusCode).toBe(400);

    const staffEmail = `staff-${randomUUID()}@example.test`;
    const staffMember = await app.inject({
      method: "POST",
      url: "/admin/users",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { email: staffEmail, role: "moderator" },
    });
    expect(staffMember.statusCode).toBe(201);
    expect(staffMember.json()).toMatchObject({ user: { email: staffEmail, email_verified: false, subscription_tier: "free" }, setup_email_sent: true });
    expect(staffMember.body).not.toContain("password");
    expect(staffMember.body).not.toContain("token");
    expect(testAccountMailMessages.at(-1)).toMatchObject({ to: staffEmail, kind: "verify" });
    expect((await login(staffEmail, "unused-invite-password")).statusCode).toBe(401);

    const firstStaffInvite = testAccountMailMessages.at(-1)!.token;
    const resendInvitation = await app.inject({
      method: "POST",
      url: `/admin/users/${staffMember.json().user.id}/resend-verification`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(resendInvitation.statusCode).toBe(200);
    expect(resendInvitation.json()).toEqual({ email_sent: true });
    const refreshedStaffInvite = testAccountMailMessages.at(-1)!.token;
    expect(refreshedStaffInvite).not.toBe(firstStaffInvite);
    expect((await app.inject({ method: "POST", url: "/auth/verify-email", payload: { token: firstStaffInvite } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/auth/verify-email", payload: { token: refreshedStaffInvite } })).statusCode).toBe(200);

    const staffResetRequest = await app.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: staffEmail } });
    expect(staffResetRequest.statusCode).toBe(202);
    expect(testAccountMailMessages.at(-1)).toMatchObject({ to: staffEmail, kind: "reset" });
    const staffResetToken = testAccountMailMessages.at(-1)!.token;
    const staffPassword = "staff-password-safe";
    expect((await app.inject({ method: "POST", url: "/auth/password-reset/confirm", payload: { token: staffResetToken, password: staffPassword } })).statusCode).toBe(200);
    const staffLogin = await login(staffEmail, staffPassword, `staff-device-${randomUUID()}`);
    expect(staffLogin.statusCode).toBe(200);
    const moderatorCatalog = await app.inject({ method: "GET", url: "/staff/catalog", headers: { authorization: `Bearer ${staffLogin.json().access_token}` } });
    const adminCatalog = await app.inject({ method: "GET", url: "/admin/catalog", headers: { authorization: `Bearer ${adminToken}` } });
    expect(moderatorCatalog.statusCode).toBe(200);
    expect(moderatorCatalog.json().games).toHaveLength(adminCatalog.json().games.length);
    const moderatorReleases = await app.inject({ method: "GET", url: "/releases", headers: { authorization: `Bearer ${staffLogin.json().access_token}` } });
    const adminReleases = await app.inject({ method: "GET", url: "/releases", headers: { authorization: `Bearer ${adminToken}` } });
    expect(moderatorReleases.json().releases.map((release: { id: string }) => release.id)).toEqual(adminReleases.json().releases.map((release: { id: string }) => release.id));
    const suspendedStaff = await app.inject({
      method: "PATCH",
      url: `/admin/users/${staffMember.json().user.id}/active`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: false },
    });
    expect(suspendedStaff.statusCode).toBe(200);
    expect(suspendedStaff.json()).toEqual({ user: { id: staffMember.json().user.id, active: false } });
    expect((await app.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${staffLogin.json().access_token}` } })).statusCode).toBe(401);
    expect((await login(staffEmail, staffPassword, `staff-device-retry-${randomUUID()}`)).statusCode).toBe(401);
    const restoredStaff = await app.inject({
      method: "PATCH",
      url: `/admin/users/${staffMember.json().user.id}/active`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: true },
    });
    expect(restoredStaff.statusCode).toBe(200);
    expect((await login(staffEmail, staffPassword, `staff-device-restored-${randomUUID()}`)).statusCode).toBe(200);

    const publisherSource = await app.inject({
      method: "POST",
      url: "/games/game-aurora/sources",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { type: "project", display_name: "Partner translation project", url: "https://example.test/translation-project" },
    });
    expect(publisherSource.statusCode).toBe(201);
    const cabinetAfterStaffChanges = await app.inject({
      method: "GET",
      url: "/me/cabinet",
      headers: { authorization: `Bearer ${credentials.access_token}` },
    });
    expect(cabinetAfterStaffChanges.statusCode).toBe(200);

    const secondAccountEmail = `other-account-${randomUUID()}@example.test`;
    await register(secondAccountEmail);
    const secondVerificationToken = testAccountMailMessages.at(-1)!.token;
    expect((await app.inject({
      method: "POST",
      url: "/auth/verify-email",
      payload: { token: secondVerificationToken },
    })).statusCode).toBe(200);
    const secondDeviceLogin = await login(secondAccountEmail, "correct-horse-battery", `account-device-${randomUUID()}`);
    expect(secondDeviceLogin.statusCode).toBe(200);
    const secondDeviceCredentials = secondDeviceLogin.json() as Credentials;
    const forbiddenDeviceRevocation = await app.inject({
      method: "POST",
      url: "/auth/device/revoke",
      headers: { authorization: `Bearer ${secondDeviceCredentials.access_token}` },
      payload: { device_id: credentials.device.id },
    });
    expect(forbiddenDeviceRevocation.statusCode).toBe(404);

    const revoked = await app.inject({
      method: "POST",
      url: "/auth/device/revoke",
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: { device_id: credentials.device.id },
    });
    expect(revoked.statusCode).toBe(200);
    expect((await app.inject({
      method: "GET",
      url: "/me/cabinet",
      headers: { authorization: `Bearer ${credentials.access_token}` },
    })).statusCode).toBe(401);
    expect((await login(email, password, `account-device-${randomUUID()}`)).statusCode).toBe(200);
  });

  it("keeps duplicate registration/resend responses generic and replaces old verification links", async () => {
    const email = `resend-${randomUUID()}@example.test`;
    await register(email);
    const firstToken = testAccountMailMessages[0].token;

    const duplicate = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { email: email.toUpperCase(), password: "another-safe-password" },
    });
    expect(duplicate.statusCode).toBe(202);
    expect(duplicate.json()).toEqual({ ok: true });
    expect(testAccountMailMessages).toHaveLength(2);
    const secondToken = testAccountMailMessages[1].token;
    expect(secondToken).not.toBe(firstToken);

    expect((await app.inject({
      method: "POST",
      url: "/auth/verify-email",
      payload: { token: firstToken },
    })).statusCode).toBe(400);
    expect((await app.inject({
      method: "POST",
      url: "/auth/verify-email",
      payload: { token: secondToken },
    })).statusCode).toBe(200);

    const unknown = await app.inject({
      method: "POST",
      url: "/auth/resend-verification",
      payload: { email: `missing-${randomUUID()}@example.test` },
    });
    expect(unknown.statusCode).toBe(202);
    expect(unknown.json()).toEqual(duplicate.json());
  });

  it("uses one-time password reset links, revokes refresh tokens, and supports authenticated change", async () => {
    const email = `password-${randomUUID()}@example.test`;
    const originalPassword = "original-password-one";
    const resetPassword = "reset-password-two";
    const changedPassword = "changed-password-three";
    await register(email, originalPassword);
    const verificationToken = testAccountMailMessages[0].token;
    await app.inject({ method: "POST", url: "/auth/verify-email", payload: { token: verificationToken } });

    const initialLogin = await login(email, originalPassword, `password-device-${randomUUID()}`);
    expect(initialLogin.statusCode).toBe(200);
    const previous = initialLogin.json() as Credentials;
    const resetTargetSession = await createProviderToken(previous);
    expect((await sendProviderHeartbeat(resetTargetSession.sessionId, resetTargetSession.providerToken)).statusCode).toBe(200);

    const unknownRequest = await app.inject({
      method: "POST",
      url: "/auth/password-reset/request",
      payload: { email: `missing-${randomUUID()}@example.test` },
    });
    const resetRequest = await app.inject({
      method: "POST",
      url: "/auth/password-reset/request",
      payload: { email },
    });
    expect(resetRequest.statusCode).toBe(202);
    expect(resetRequest.json()).toEqual(unknownRequest.json());
    const resetToken = testAccountMailMessages.at(-1)!.token;
    expect(testAccountMailMessages.at(-1)!.kind).toBe("reset");

    expect((await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: resetToken, password: "short" },
    })).statusCode).toBe(400);
    expect((await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: resetToken, password: resetPassword },
    })).statusCode).toBe(200);
    expect((await sendProviderHeartbeat(resetTargetSession.sessionId, resetTargetSession.providerToken)).statusCode).toBe(401);
    expect((await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: resetToken, password: "unused-password-three" },
    })).statusCode).toBe(400);

    expect((await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: previous.refresh_token },
    })).statusCode).toBe(401);
    expect((await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${previous.access_token}` },
    })).statusCode).toBe(401);
    expect((await login(email, originalPassword)).statusCode).toBe(401);

    const resetLogin = await login(email, resetPassword, `password-device-${randomUUID()}`);
    expect(resetLogin.statusCode).toBe(200);
    const resetCredentials = resetLogin.json() as Credentials;
    const changeTargetSession = await createProviderToken(resetCredentials);
    expect((await sendProviderHeartbeat(changeTargetSession.sessionId, changeTargetSession.providerToken)).statusCode).toBe(200);
    const changed = await app.inject({
      method: "POST",
      url: "/auth/password/change",
      headers: { authorization: `Bearer ${resetCredentials.access_token}` },
      payload: { current_password: resetPassword, new_password: changedPassword },
    });
    expect(changed.statusCode).toBe(200);
    expect((await sendProviderHeartbeat(changeTargetSession.sessionId, changeTargetSession.providerToken)).statusCode).toBe(401);
    expect((await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: resetCredentials.refresh_token },
    })).statusCode).toBe(401);
    expect((await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${resetCredentials.access_token}` },
    })).statusCode).toBe(401);
    expect((await login(email, resetPassword)).statusCode).toBe(401);
    expect((await login(email, changedPassword)).statusCode).toBe(200);
  });
});
