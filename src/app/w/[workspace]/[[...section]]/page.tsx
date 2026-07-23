import { WorkspaceApp } from "@/components/workspace-app";

export default async function WorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return <WorkspaceApp workspaceSlug={workspace} />;
}
