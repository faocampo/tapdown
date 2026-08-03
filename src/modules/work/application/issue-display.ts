import { toDateOnly } from "@/lib/utils";
import type { FilterAst } from "./filter";

type SortableIssue = { id: string; identifier: string; title: string; priority: "urgent" | "high" | "medium" | "low" | "none"; createdAt: string; updatedAt: string; dueDate?: string | null };

const priorityOrder: Record<SortableIssue["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
export const issueVisibleFields = ["status", "label", "priority", "assignees", "dueDate"] as const;
export type IssueVisibleField = typeof issueVisibleFields[number];

export function normalizeVisibleIssueFields(fields: readonly string[]) {
  const selected = new Set(fields);
  return issueVisibleFields.filter((field) => selected.has(field));
}

function comparable(issue: SortableIssue, field: string) {
  if (field === "priority") return priorityOrder[issue.priority];
  if (field === "title") return issue.title.toLocaleLowerCase();
  if (field === "dueDate") return toDateOnly(issue.dueDate) ?? "9999-12-31";
  if (field === "createdAt" || field === "updatedAt") return new Date(issue[field]).getTime();
  return undefined;
}

export function sortIssues<T extends SortableIssue>(issues: T[], sort: FilterAst["sort"]) {
  if (!sort.length) return issues;
  return [...issues].sort((left, right) => {
    for (const definition of sort) {
      const leftValue = comparable(left, definition.field);
      const rightValue = comparable(right, definition.field);
      if (leftValue === undefined || rightValue === undefined || leftValue === rightValue) continue;
      const comparison = typeof leftValue === "string" && typeof rightValue === "string" ? leftValue.localeCompare(rightValue) : Number(leftValue) - Number(rightValue);
      if (comparison) return definition.direction === "desc" ? -comparison : comparison;
    }
    return left.identifier.localeCompare(right.identifier) || left.id.localeCompare(right.id);
  });
}
