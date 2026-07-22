import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { initiatives, projects, seedIssues } from "@/modules/work/infrastructure/seed";

export function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    await resolveActor();
    const query = request.nextUrl.searchParams.get("q")?.trim().toLowerCase() ?? "";
    const exact = seedIssues.filter((issue) => issue.identifier.toLowerCase() === query || issue.title.toLowerCase() === query);
    const issueMatches = seedIssues.filter((issue) => !exact.includes(issue) && `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(query));
    const results = [...exact, ...issueMatches].map((issue) => ({ type: "issue", id: issue.identifier, title: issue.title, highlight: issue.title }));
    results.push(...projects.filter((project) => `${project.name} ${project.summary}`.toLowerCase().includes(query)).map((project) => ({ type: "project", id: project.id, title: project.name, highlight: project.name })));
    results.push(...initiatives.filter((initiative) => `${initiative.name} ${initiative.summary}`.toLowerCase().includes(query)).map((initiative) => ({ type: "initiative", id: initiative.id, title: initiative.name, highlight: initiative.name })));
    return NextResponse.json({ data: results.slice(0, 50), requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
