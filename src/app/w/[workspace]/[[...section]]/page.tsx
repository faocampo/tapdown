import { Suspense } from "react";
import { WorkspaceApp } from "@/components/workspace-app";

export default async function WorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return <Suspense><WorkspaceApp workspaceSlug={workspace} /></Suspense>;
}
