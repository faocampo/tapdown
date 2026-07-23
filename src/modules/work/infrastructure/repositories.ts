import { Prisma, PrismaClient } from "@/generated/prisma/client";

export const issueInclude = {
  team: { select: { id: true, key: true, name: true, workflowId: true } },
  project: { select: { id: true, name: true, initiativeId: true } },
  state: { select: { id: true, name: true, category: true, color: true, position: true } },
  assignees: { include: { user: true } },
  labels: { include: { label: true } },
  comments: { where: { deletedAt: null }, orderBy: { createdAt: "asc" as const }, include: { author: true } },
  activities: { orderBy: { createdAt: "asc" as const } },
  links: true,
} satisfies Prisma.IssueInclude;

export type IssueRow = Prisma.IssueGetPayload<{ include: typeof issueInclude }>;

export type IssueListQuery = {
  where: Prisma.IssueWhereInput;
  take: number;
  cursor?: string;
};

export function createWorkRepository(prisma: PrismaClient) {
  return {
    listIssues({ where, take, cursor }: IssueListQuery) {
      return prisma.issue.findMany({
        where,
        include: issueInclude,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: take + 1,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
    },

    findIssue(where: Prisma.IssueWhereInput) {
      return prisma.issue.findFirst({ where, include: issueInclude });
    },
  };
}
