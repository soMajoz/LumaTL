import type { CSSProperties } from "react";
import type { ProfileAvatarId } from "@lumatl/shared-types";
import {
  Bird,
  Cat,
  Check,
  CloudMoon,
  Dog,
  Fish,
  Flame,
  Flower2,
  Gamepad2,
  Gem,
  Ghost,
  Heart,
  Leaf,
  Moon,
  Orbit,
  Rabbit,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Sun,
  type LucideIcon,
} from "lucide-react";

export type { ProfileAvatarId } from "@lumatl/shared-types";

export const profileAvatarPresets = [
  { id: "cat", label: "Кот", icon: Cat, accent: "#ffd167", backdrop: "#403126" },
  { id: "dog", label: "Пёс", icon: Dog, accent: "#ff967f", backdrop: "#462b35" },
  { id: "rabbit", label: "Кролик", icon: Rabbit, accent: "#d6b7ff", backdrop: "#352c4b" },
  { id: "bird", label: "Птица", icon: Bird, accent: "#8cdbd0", backdrop: "#1d3d43" },
  { id: "fish", label: "Рыба", icon: Fish, accent: "#8dc7ff", backdrop: "#1e354f" },
  { id: "moon", label: "Луна", icon: Moon, accent: "#d6c8ff", backdrop: "#302d50" },
  { id: "sun", label: "Солнце", icon: Sun, accent: "#ffd167", backdrop: "#46392a" },
  { id: "star", label: "Звезда", icon: Star, accent: "#ffb2a1", backdrop: "#452c3c" },
  { id: "orbit", label: "Орбита", icon: Orbit, accent: "#8cdbd0", backdrop: "#1f3d44" },
  { id: "cloud-moon", label: "Ночное облако", icon: CloudMoon, accent: "#aac8ff", backdrop: "#263653" },
  { id: "gamepad", label: "Геймпад", icon: Gamepad2, accent: "#ff967f", backdrop: "#472c36" },
  { id: "rocket", label: "Ракета", icon: Rocket, accent: "#8cdbd0", backdrop: "#1f4042" },
  { id: "ghost", label: "Призрак", icon: Ghost, accent: "#d6c8ff", backdrop: "#342e4b" },
  { id: "sparkles", label: "Искры", icon: Sparkles, accent: "#ffd167", backdrop: "#453928" },
  { id: "gem", label: "Кристалл", icon: Gem, accent: "#8dc7ff", backdrop: "#233c50" },
  { id: "heart", label: "Сердце", icon: Heart, accent: "#ff9f9a", backdrop: "#482d3b" },
  { id: "leaf", label: "Лист", icon: Leaf, accent: "#9ed48e", backdrop: "#293e34" },
  { id: "flower", label: "Цветок", icon: Flower2, accent: "#ffb3c7", backdrop: "#482d40" },
  { id: "flame", label: "Огонёк", icon: Flame, accent: "#ff967f", backdrop: "#492f31" },
  { id: "shield", label: "Страж", icon: Shield, accent: "#91d7ce", backdrop: "#233d43" },
] as const satisfies readonly { id: ProfileAvatarId; label: string; icon: LucideIcon; accent: string; backdrop: string }[];

type AvatarStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const storagePrefix = "lumatl.profile.avatar.v1:";

function avatarStorageKey(accountId: string): string {
  return storagePrefix + encodeURIComponent(accountId);
}

function getStorage(storage?: AvatarStorage): AvatarStorage | null {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function isProfileAvatarId(value: unknown): value is ProfileAvatarId {
  return typeof value === "string" && profileAvatarPresets.some((preset) => preset.id === value);
}

export function readProfileAvatar(accountId: string, storage?: AvatarStorage): ProfileAvatarId | null {
  const target = getStorage(storage);
  if (!target || !accountId) return null;
  try {
    const value = target.getItem(avatarStorageKey(accountId));
    return isProfileAvatarId(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveProfileAvatar(accountId: string, avatarId: ProfileAvatarId | null, storage?: AvatarStorage): boolean {
  const target = getStorage(storage);
  if (!target || !accountId) return false;
  try {
    const key = avatarStorageKey(accountId);
    if (avatarId === null) target.removeItem(key);
    else target.setItem(key, avatarId);
    return true;
  } catch {
    return false;
  }
}

export function ProfileAvatarMark({ avatarId, fallback, className, iconSize }: { avatarId: ProfileAvatarId | null; fallback: string; className: string; iconSize: number }) {
  const preset = profileAvatarPresets.find((candidate) => candidate.id === avatarId);
  if (!preset) return <span className={className} aria-hidden="true">{fallback}</span>;
  const Icon = preset.icon;
  const style = {
    "--profile-avatar-accent": preset.accent,
    "--profile-avatar-backdrop": preset.backdrop,
  } as CSSProperties;
  return <span className={className + " profile-avatar-mark"} style={style} aria-hidden="true"><Icon size={iconSize} strokeWidth={2.15} /></span>;
}

export function ProfileAvatarChoices({ selected, onSelect, disabled = false }: { selected: ProfileAvatarId | null; onSelect: (avatarId: ProfileAvatarId) => void; disabled?: boolean }) {
  return <div className="profile-avatar-grid" aria-label="Готовые аватары">
    {profileAvatarPresets.map((preset) => {
      const Icon = preset.icon;
      const isSelected = selected === preset.id;
      const style = {
        "--profile-avatar-accent": preset.accent,
        "--profile-avatar-backdrop": preset.backdrop,
      } as CSSProperties;
      return <button key={preset.id} className={isSelected ? "profile-avatar-choice is-selected" : "profile-avatar-choice"} type="button" title={preset.label} aria-label={"Аватар: " + preset.label} aria-pressed={isSelected} disabled={disabled} onClick={() => onSelect(preset.id)} style={style}>
        <span className="profile-avatar-choice-art" aria-hidden="true"><Icon size={24} strokeWidth={2} /></span>
        {isSelected && <span className="profile-avatar-choice-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
      </button>;
    })}
  </div>;
}
