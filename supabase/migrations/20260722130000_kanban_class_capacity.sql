-- Governed class defaults: Expedite is limited to one active item per workflow.
insert into public.kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, class_of_service, allow_override)
select gen_random_uuid(), policy.workspace_id, policy.id, 'Expedite WIP', 1, 'class_of_service'::"KanbanLimitScope", 'expedite'::"ClassOfService", true
from public.kanban_policies policy
where policy.status in ('observing', 'enforced')
  and not exists (
    select 1 from public.kanban_wip_limits existing
    where existing.policy_id = policy.id and existing.scope = 'class_of_service'::"KanbanLimitScope"
      and existing.class_of_service = 'expedite'::"ClassOfService"
  );
