import { describe, expect, it } from "vitest";
import { getCatalogCardAccess } from "../apps/desktop-loader/src/catalog-access";

describe("desktop launcher catalog access presentation", () => {
  it("keeps restricted games visible and lets the server make the final launch decision", () => {
    const freeGame = getCatalogCardAccess("free", "free", true);
    const vipGame = getCatalogCardAccess("free", "vip", true);
    const premiumGame = getCatalogCardAccess("free", "premium", true);

    expect(freeGame).toEqual({ canOpen: true, canAttemptLaunch: true, showUpgradeHint: false, accessUnknown: false, runtimeUnavailable: false });
    expect(vipGame).toEqual({ canOpen: true, canAttemptLaunch: true, showUpgradeHint: true, accessUnknown: false, runtimeUnavailable: false });
    expect(premiumGame).toEqual({ canOpen: true, canAttemptLaunch: true, showUpgradeHint: true, accessUnknown: false, runtimeUnavailable: false });
  });

  it("does not infer Free access when the account tier has not been verified", () => {
    expect(getCatalogCardAccess(null, "free", true)).toEqual({
      canOpen: true,
      canAttemptLaunch: false,
      showUpgradeHint: false,
      accessUnknown: true,
      runtimeUnavailable: false,
    });
  });

  it("shows missing runtime support separately without hiding account or subscription details", () => {
    expect(getCatalogCardAccess("premium", "free", false)).toEqual({
      canOpen: true,
      canAttemptLaunch: false,
      showUpgradeHint: false,
      accessUnknown: false,
      runtimeUnavailable: true,
    });
  });
});
