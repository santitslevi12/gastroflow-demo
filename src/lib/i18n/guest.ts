import { en } from "@/lib/i18n/en";
import { hu, type GuestDictionary } from "@/lib/i18n/hu";

/** Guest-menu language (HU/EN toggle, CLAUDE.md §0), persisted in a cookie. */
export type GuestLang = "hu" | "en";

export const GUEST_LANG_COOKIE = "gf_lang";

export function parseGuestLang(value: string | undefined | null): GuestLang {
  return value === "en" ? "en" : "hu";
}

export function guestDictionary(lang: GuestLang): GuestDictionary {
  return lang === "en" ? en.guest : hu.guest;
}

/** Picks the localized text, falling back to Hungarian when EN is missing. */
export function localized(lang: GuestLang, huText: string, enText: string | null | undefined): string {
  return lang === "en" && enText ? enText : huText;
}
