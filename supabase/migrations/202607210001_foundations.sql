-- Curve tenant isolation, search, identifier allocation, and immutable audit foundations.
create extension if not exists pg_trgm;

create or replace function public.current_workspace_ids()
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select workspace_id from memberships
  where user_id = auth.uid() and status = 'active';
$$;

create or replace function public.allocate_issue_number(target_team_id uuid)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare next_number integer;
begin
  perform pg_advisory_xact_lock(hashtext(target_team_id::text));
  select coalesce(max(number), 0) + 1 into next_number from issues where team_id = target_team_id;
  return next_number;
end;
$$;

alter table workspaces enable row level security;
alter table teams enable row level security;
alter table workflows enable row level security;
alter table workflow_states enable row level security;
alter table initiatives enable row level security;
alter table projects enable row level security;
alter table issues enable row level security;
alter table comments enable row level security;
alter table labels enable row level security;
alter table activities enable row level security;
alter table saved_views enable row level security;

create policy workspace_member_read on workspaces for select
using (id in (select public.current_workspace_ids()));
create policy team_member_read on teams for select
using (workspace_id in (select public.current_workspace_ids()));
create policy workflow_member_read on workflows for select
using (workspace_id in (select public.current_workspace_ids()));
create policy initiative_member_read on initiatives for select
using (workspace_id in (select public.current_workspace_ids()));
create policy project_member_read on projects for select
using (workspace_id in (select public.current_workspace_ids()));
create policy issue_member_read on issues for select
using (workspace_id in (select public.current_workspace_ids()));
create policy comment_member_read on comments for select
using (workspace_id in (select public.current_workspace_ids()));
create policy label_member_read on labels for select
using (workspace_id in (select public.current_workspace_ids()));
create policy activity_member_read on activities for select
using (workspace_id in (select public.current_workspace_ids()));
create policy saved_view_member_read on saved_views for select
using (workspace_id in (select public.current_workspace_ids()));

-- Browser clients can propose only member-owned comments. Application services own all other writes.
create policy comment_author_insert on comments for insert
with check (
  author_id = auth.uid()
  and workspace_id in (select public.current_workspace_ids())
  and exists (select 1 from issues i where i.id = issue_id and i.workspace_id = comments.workspace_id)
);
create policy comment_author_update on comments for update
using (author_id = auth.uid() and workspace_id in (select public.current_workspace_ids()))
with check (author_id = auth.uid() and workspace_id in (select public.current_workspace_ids()));

create index if not exists issues_search_trgm_idx on issues using gin (search_text gin_trgm_ops);
create index if not exists comments_search_trgm_idx on comments using gin (plaintext gin_trgm_ops);

revoke all on function public.allocate_issue_number(uuid) from public, anon, authenticated;
grant execute on function public.allocate_issue_number(uuid) to service_role;
