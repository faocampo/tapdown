import type { TransitionActor } from "@/modules/kanban/domain/types";

export type CustomerSensitivity = "internal" | "customer_approved" | "restricted";
export type RetentionClass = "standard" | "extended" | "legal_hold";
export type EvidenceReadContext = "ledger" | "aggregation" | "contextual" | "export";

export type EvidencePrivacyInput = {
  sensitivity: CustomerSensitivity;
  reviewStatus: string;
  evidenceRetentionUntil?: Date | string | null;
  customerRetentionUntil?: Date | string | null;
  retentionClass?: RetentionClass | string | null;
};

export function canManageCustomerEvidence(actor: TransitionActor) {
  return actor.role === "admin" || actor.role === "manager";
}

export function assertCustomerEvidenceManager(actor: TransitionActor) {
  if (!canManageCustomerEvidence(actor)) {
    throw Object.assign(new Error("Customer evidence requires a manager or administrator."), { code: "FORBIDDEN" });
  }
}

function timestamp(value: Date | string | null | undefined) {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

export function customerEvidencePrivacy(
  input: EvidencePrivacyInput,
  context: EvidenceReadContext,
  options: { includeInternal?: boolean; now?: Date } = {},
) {
  const now = (options.now ?? new Date()).getTime();
  const retained = input.retentionClass === "legal_hold"
    || [timestamp(input.evidenceRetentionUntil), timestamp(input.customerRetentionUntil)]
      .filter((value): value is number => value !== null)
      .every((value) => value > now);
  const accepted = input.reviewStatus === "accepted";
  const allowedSensitivity = input.sensitivity === "customer_approved"
    || (Boolean(options.includeInternal) && input.sensitivity === "internal" && context !== "export");
  const visible = retained && (
    context === "ledger"
      ? true
      : context === "aggregation"
        ? input.sensitivity !== "restricted"
        : accepted && allowedSensitivity
  );
  return {
    visible,
    retained,
    redacted: !retained || (context !== "ledger" && !allowedSensitivity),
    reason: !retained
      ? "retention_expired" as const
      : input.sensitivity === "restricted" && context !== "ledger"
        ? "restricted" as const
        : !accepted && ["contextual", "export"].includes(context)
          ? "not_accepted" as const
          : !allowedSensitivity && ["contextual", "export"].includes(context)
            ? "not_approved_for_context" as const
            : null,
  };
}
