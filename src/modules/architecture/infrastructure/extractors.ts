import type { ArchitectureSnapshotInput } from "../application/schemas";

function lineNumber(source: string, offset: number) { return source.slice(0, offset).split("\n").length; }
export function extractArchitectureSnapshot(input: { revision: string; prismaSchema?: string; openApi?: Record<string, unknown>; kubernetes?: string }): ArchitectureSnapshotInput {
  const components: ArchitectureSnapshotInput["components"] = []; const relationships: ArchitectureSnapshotInput["relationships"] = [];
  for (const match of input.prismaSchema?.matchAll(/^model\s+(\w+)/gm) ?? []) { const key = `db.${match[1]!.toLowerCase()}`; components.push({ key, name: match[1]!, kind: "database", evidence: [{ source: "prisma/schema.prisma", line: lineNumber(input.prismaSchema!, match.index ?? 0), confidence: 100 }] }); }
  for (const path of Object.keys(input.openApi?.paths && typeof input.openApi.paths === "object" ? input.openApi.paths : {})) { const key = `api.${path.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "root"}`; components.push({ key, name: path, kind: "component", evidence: [{ source: "openapi", confidence: 100 }] }); }
  for (const match of input.kubernetes?.matchAll(/kind:\s*([A-Za-z]+)[\s\S]*?metadata:\s*\n\s+name:\s*([^\s#]+)/g) ?? []) { const key = `runtime.${match[2]!.toLowerCase()}`; components.push({ key, name: match[2]!, kind: "container", evidence: [{ source: "kubernetes", line: lineNumber(input.kubernetes!, match.index ?? 0), confidence: 100 }] }); }
  const unique = new Map(components.map((component) => [component.key, component])); const normalized = [...unique.values()].sort((left, right) => left.key.localeCompare(right.key)); const databases = normalized.filter((component) => component.kind === "database"); const containers = normalized.filter((component) => component.kind === "container"); for (const container of containers) for (const database of databases) relationships.push({ sourceKey: container.key, targetKey: database.key, type: "persists_to", evidence: [{ source: "deterministic_extractor" }], confidence: 50 });
  return { revision: input.revision, components: normalized, relationships };
}
