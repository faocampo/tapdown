export const STATE_CATEGORIES = ["backlog", "unstarted", "started", "completed", "cancelled"] as const;
export type StateCategory = (typeof STATE_CATEGORIES)[number];

export type Priority = "urgent" | "high" | "medium" | "low" | "none";
export type WorkspaceRole = "admin" | "manager" | "member";

export interface Person {
  id: string;
  name: string;
  email: string;
  initials: string;
  color: string;
}

export interface WorkflowState {
  id: string;
  name: string;
  category: StateCategory;
  color: string;
  position: number;
}

export interface Workflow {
  id: string;
  name: string;
  states: WorkflowState[];
  transitions: Array<{ from: string; to: string }>;
}

export interface Team {
  id: string;
  key: string;
  name: string;
  color: string;
  workflowId: string;
}

export interface Issue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  teamId: string;
  projectId?: string;
  parentId?: string;
  stateId: string;
  version?: number;
  priority: Priority;
  assignees: Person[];
  labels: Array<{ id: string; name: string; color: string }>;
  estimate?: number;
  dueDate?: string;
  updatedAt: string;
  createdAt: string;
  blockedReason?: string;
  comments: Comment[];
  activities: Activity[];
  gitlabLinks?: Array<{ type: "merge_request" | "branch" | "commit"; title: string; status: string; url: string }>;
}

export interface Comment {
  id: string;
  author: Person;
  body: string;
  createdAt: string;
  editedAt?: string;
}

export interface Activity {
  id: string;
  actor: Person;
  action: string;
  detail: string;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  summary: string;
  teamId: string;
  initiativeId?: string;
  state: "planned" | "active" | "paused" | "completed" | "cancelled";
  health: "on_track" | "at_risk" | "off_track";
  owner: Person;
  startDate: string;
  targetDate: string;
  progressMode: "manual" | "automatic";
  progress: number;
}

export interface Initiative {
  id: string;
  name: string;
  summary: string;
  state: "planned" | "active" | "completed" | "cancelled";
  owner: Person;
  startDate: string;
  targetDate: string;
  progressMode: "manual" | "automatic";
  progress: number;
  projectIds: string[];
}

export interface SessionActor {
  userId: string;
  workspaceId: string;
  role: WorkspaceRole;
  teamIds: string[];
}
