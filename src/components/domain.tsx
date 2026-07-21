import { AlertCircle, CheckCircle2, Circle, CircleDashed, Clock3, SignalHigh, SignalLow, SignalMedium } from "lucide-react";
import { cn, initials } from "@/lib/utils";
import type { Person, Priority, Project, WorkflowState } from "@/modules/work/domain/types";

export function AvatarStack({ people, max = 3 }: { people: Person[]; max?: number }) {
  return (
    <div className="avatar-stack" aria-label={people.map((person) => person.name).join(", ") || "Unassigned"}>
      {people.slice(0, max).map((person) => (
        <span className="avatar" style={{ background: person.color }} title={person.name} key={person.id}>{person.initials || initials(person.name)}</span>
      ))}
      {!people.length && <span className="avatar avatar-empty">?</span>}
      {people.length > max && <span className="avatar avatar-more">+{people.length - max}</span>}
    </div>
  );
}

export function WorkflowStateBadge({ state, compact = false }: { state: WorkflowState; compact?: boolean }) {
  const Icon = state.category === "completed" ? CheckCircle2 : state.category === "started" ? CircleDashed : state.category === "backlog" ? Circle : Clock3;
  return <span className={cn("state-badge", compact && "state-badge-compact")} style={{ "--state": state.color } as React.CSSProperties}><Icon size={13} /><span>{state.name}</span></span>;
}

export function PriorityIcon({ priority, withLabel = false }: { priority: Priority; withLabel?: boolean }) {
  const Icon = priority === "urgent" ? AlertCircle : priority === "high" ? SignalHigh : priority === "medium" ? SignalMedium : priority === "low" ? SignalLow : Circle;
  return <span className={cn("priority", `priority-${priority}`)} title={`${priority} priority`}><Icon size={15} />{withLabel && <span>{priority[0].toUpperCase() + priority.slice(1)}</span>}</span>;
}

export function ProgressBar({ value, color = "var(--accent)" }: { value: number; color?: string }) {
  return <div className="progress-track" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} /></div>;
}

export function HealthBadge({ health }: { health: Project["health"] }) {
  return <span className={cn("health", `health-${health}`)}><span />{health.replace("_", " ")}</span>;
}
