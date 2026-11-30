import { isDemoAwaitingSchedule } from "./salesCompensation";

export function formatDemoScheduledDate(value: string | Date | null | undefined, locale = "en-US"): string {
  if (value == null || value === "") return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Never invents a datetime for unscheduled assigned requests. */
export function formatDemoScheduleDisplay(
  value: string | Date | null | undefined,
  status?: string | null,
  options?: { locale?: string; unscheduledLabel?: string },
): string {
  if (status && isDemoAwaitingSchedule(status)) return options?.unscheduledLabel ?? "Not scheduled yet";
  return formatDemoScheduledDate(value, options?.locale);
}
