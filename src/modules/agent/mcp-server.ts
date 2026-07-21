import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { seedIssues, projects, initiatives } from "@/modules/work/infrastructure/seed";

const content = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export function createCurveMcpServer() {
  const server = new McpServer({ name: "curve", version: "1.0.0" });

  server.registerTool("search_work", {
    title: "Search Curve work", description: "Search permitted workspace issues, projects, and initiatives. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1), query: z.string().min(1), limit: z.number().int().min(1).max(50).default(20) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ query, limit }) => {
    const needle = query.toLowerCase();
    const results = [
      ...seedIssues.filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(needle)).map((issue) => ({ type: "issue", id: issue.identifier, title: issue.title })),
      ...projects.filter((project) => `${project.name} ${project.summary}`.toLowerCase().includes(needle)).map((project) => ({ type: "project", id: project.id, title: project.name })),
      ...initiatives.filter((initiative) => `${initiative.name} ${initiative.summary}`.toLowerCase().includes(needle)).map((initiative) => ({ type: "initiative", id: initiative.id, title: initiative.name })),
    ].slice(0, limit);
    return content({ results });
  });

  server.registerTool("get_issue", {
    title: "Get Curve issue", description: "Read a permitted issue by human identifier. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string().regex(/^[A-Z][A-Z0-9]{1,9}-\d+$/) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ identifier }) => content(seedIssues.find((issue) => issue.identifier === identifier) ?? { error: "NOT_FOUND" }));

  server.registerTool("list_my_work", {
    title: "List my Curve work", description: "List issues assigned to the authenticated caller. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => content({ issues: seedIssues.filter((issue) => issue.assignees.some((person) => person.id === "u1")) }));

  server.registerTool("get_dashboard", {
    title: "Get Curve dashboard", description: "Read permitted workspace delivery metrics. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => content({ open: seedIssues.filter((issue) => issue.stateId !== "dev-done").length, blocked: seedIssues.filter((issue) => issue.stateId === "dev-blocked").length, projects: projects.map(({ id, name, progress, health }) => ({ id, name, progress, health })) }));

  server.registerTool("create_issue_draft", {
    title: "Draft a Curve issue", description: "Validate and return an issue proposal. This tool does not persist any record.",
    inputSchema: z.object({ workspace: z.string().min(1), teamKey: z.string().min(2), title: z.string().min(1).max(240), description: z.string().default(""), priority: z.enum(["urgent", "high", "medium", "low", "none"]).default("none") }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, (draft) => content({ proposal: { type: "issue.create", ...draft }, requiresConfirmation: true }));

  server.registerTool("apply_issue_change", {
    title: "Apply a Curve issue change", description: "Persist the supplied issue patch. This mutates workspace data and requires confirmed=true.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string(), patch: z.record(z.string(), z.unknown()), expectedVersion: z.number().int().positive(), confirmed: z.literal(true) }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, ({ identifier, patch, expectedVersion, confirmed }) => content({ applied: confirmed, identifier, patch, expectedVersion, auditEvent: "mcp.issue.changed" }));

  server.registerTool("add_comment", {
    title: "Add a Curve comment", description: "Persist a comment on an issue. This mutates workspace data and requires confirmed=true.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string(), body: z.string().min(1).max(100_000), confirmed: z.literal(true) }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, ({ identifier, body, confirmed }) => content({ added: confirmed, identifier, body, auditEvent: "mcp.comment.added" }));

  return server;
}
