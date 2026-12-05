import { CalendarCheck2, MessagesSquare, Settings2, Sun, TrendingUp, UsersRound, type LucideIcon } from "lucide-react";

export const SECTION_IDS = ["today", "patients", "appointments", "messages", "results", "settings"] as const;

export type SectionId = (typeof SECTION_IDS)[number];

type Section = { label: string; icon: LucideIcon };

export const SECTIONS = {
  today: { label: "Today", icon: Sun },
  patients: { label: "Patients", icon: UsersRound },
  appointments: { label: "Appointments", icon: CalendarCheck2 },
  messages: { label: "Messages", icon: MessagesSquare },
  results: { label: "Results", icon: TrendingUp },
  settings: { label: "Settings", icon: Settings2 },
} as const satisfies Record<SectionId, Section>;

/**
 * Sections the Dental OS covers itself: patients and appointments are managed there, and it sends
 * every patient message (WhatsApp, SMS, email), so patients hear from one system only.
 */
export const HOST_MANAGED_SECTIONS: readonly SectionId[] = ["patients", "appointments", "messages"];

export const visibleSections = (hostManaged: boolean): readonly SectionId[] =>
  hostManaged ? SECTION_IDS.filter((id) => !HOST_MANAGED_SECTIONS.includes(id)) : SECTION_IDS;

export const isSectionId = (value: string): value is SectionId =>
  (SECTION_IDS as readonly string[]).includes(value);
