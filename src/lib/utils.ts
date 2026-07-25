import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export type DateOnlyParts = { year: number; month: number; day: number };

export function parseDateOnly(value: string | null | undefined): DateOnlyParts | null {
  if (!value) return null;
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year
    || candidate.getUTCMonth() !== month - 1
    || candidate.getUTCDate() !== day
  ) return null;
  return { year, month, day };
}

export function toDateOnly(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    if (parseDateOnly(value)) return value;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
}

export function dateOnlyToDate(value: string | null | undefined): Date | undefined {
  const parsed = parseDateOnly(value);
  return parsed ? new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)) : undefined;
}

export function calendarDateInTimeZone(value: Date = new Date(), timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : value.toISOString().slice(0, 10);
}

export function isDateOnlyBefore(value: string | null | undefined, now: Date = new Date(), timeZone = "UTC") {
  const dateOnly = toDateOnly(value);
  return Boolean(dateOnly && dateOnly < calendarDateInTimeZone(now, timeZone));
}

export function formatDateOnly(value: string | null | undefined, options: { includeYear?: boolean } = {}) {
  const parsed = parseDateOnly(value);
  if (!parsed) return "—";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    ...(options.includeYear ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)));
}

export function formatDate(value: string | Date | null | undefined, options: { includeYear?: boolean; timeZone?: string } = {}) {
  if (!value) return "—";
  if (typeof value === "string" && parseDateOnly(value)) return formatDateOnly(value, options);
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    ...(options.includeYear ? { year: "numeric" as const } : {}),
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  }).format(date);
}

export function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
