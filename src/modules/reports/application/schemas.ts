import { z } from "zod";
export const reportSnapshotSchema = z.object({
  teamId: z.string().uuid().optional(),
  audience: z.enum(["executive", "product_leadership", "engineering_leadership", "team"]),
  datasetVersion: z.string().trim().min(1).max(200).optional(),
  sourceData: z.record(z.string(), z.unknown()).optional(),
  savedViewId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
}).superRefine(({ datasetVersion, sourceData, savedViewId }, context) => {
  if (!savedViewId && (!datasetVersion || !sourceData)) {
    context.addIssue({ code: "custom", message: "datasetVersion and sourceData are required when savedViewId is not supplied." });
  }
});
export const reportApprovalSchema = z.object({ decision: z.enum(["approved", "rejected"]), reason: z.string().trim().min(1).max(2000) });
export const reportDeliverySchema = z.object({ channel: z.enum(["slack", "email"]), recipient: z.string().trim().min(1).max(320) });
export type ReportSnapshotInput = z.infer<typeof reportSnapshotSchema>;
