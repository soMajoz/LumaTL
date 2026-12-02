import { canAccessPackage, type SubscriptionTier } from "@lumatl/shared-types";

export type CatalogCardAccess = {
  canOpen: true;
  canAttemptLaunch: boolean;
  showUpgradeHint: boolean;
  accessUnknown: boolean;
  runtimeUnavailable: boolean;
};

export function getCatalogCardAccess(
  userTier: SubscriptionTier | null,
  gameTier: SubscriptionTier,
  adapterAvailable: boolean,
): CatalogCardAccess {
  const accessUnknown = userTier === null;
  const accountHasTier = !accessUnknown && canAccessPackage(userTier, gameTier);

  return {
    canOpen: true,
    canAttemptLaunch: adapterAvailable && !accessUnknown,
    showUpgradeHint: !accessUnknown && !accountHasTier,
    accessUnknown,
    runtimeUnavailable: !adapterAvailable,
  };
}
