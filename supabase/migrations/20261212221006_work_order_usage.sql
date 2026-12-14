-- Daily minutes stay net for existing approvals, reports and older clients.
alter table public.work_order_time_versions
  add column break_minutes integer not null default 0
    check (break_minutes between 0 and 1440 and minutes + break_minutes <= 1440
      and (minutes > 0 or break_minutes = 0));

-- A rejection is an immutable decision on one version. A correction starts a new review.
create table public.work_order_time_rejections (
  time_id uuid primary key references public.work_order_time_versions(id) on delete restrict,
  reason text not null check (reason=btrim(reason) and reason ~ '[^[:space:]]' and length(reason)<=1000),
  rejected_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  rejected_at timestamptz not null default now()
);
alter table public.work_order_time_rejections enable row level security;
revoke all on public.work_order_time_rejections from public, anon, authenticated, service_role;
grant select,insert(time_id, reason) on public.work_order_time_rejections to authenticated;
create policy time_rejections_read on public.work_order_time_rejections for select to authenticated
  using (exists (select 1 from public.work_order_time_versions v where v.id=time_id));
create policy time_rejections_insert on public.work_order_time_rejections for insert to authenticated
  with check (rejected_by=(select auth.uid()) and exists (
    select 1 from public.work_order_time_versions v where v.id=time_id
      and v.actor_id<>(select auth.uid()) and private.can_manage_project(v.project_id)
  ));

create function private.check_work_order_time_decision() returns trigger
language plpgsql security invoker set search_path='' as $$
declare target public.work_order_time_versions;
begin
  select * into target from public.work_order_time_versions where id=new.time_id;
  if auth.uid() is null or target.id is null or target.actor_id=auth.uid()
    or private.can_manage_project(target.project_id) is not true
  then raise exception 'Time decision is unavailable' using errcode='42501'; end if;

  -- Same serialization key as the daily write and approval triggers.
  perform pg_advisory_xact_lock(hashtextextended(
    'work-order-time:' || target.action_id || ':' || target.actor_id || ':' || target.work_date, 0));
  if exists (select 1 from public.work_order_time_versions v
     where v.action_id=target.action_id and v.actor_id=target.actor_id
       and v.work_date=target.work_date and v.version>target.version)
    or exists (select 1 from public.work_order_time_approvals where time_id=target.id)
    or exists (select 1 from public.work_order_time_rejections where time_id=target.id)
  then raise exception 'Time registration changed' using errcode='PT409',detail='freyra.version_conflict'; end if;
  return new;
end $$;
revoke all on function private.check_work_order_time_decision() from public, anon, authenticated, service_role;
create trigger check_time_rejection before insert on public.work_order_time_rejections
  for each row execute function private.check_work_order_time_decision();
create trigger check_time_approval before insert on public.work_order_time_approvals
  for each row execute function private.check_work_order_time_decision();

-- Keep the existing review contract for older clients and extend it for the manager.
create function public.list_work_order_time_decisions(
  p_organization_id uuid, p_project_id uuid, p_action_id uuid, p_work_date date,
  p_after_actor_id uuid default null
) returns table(time_id uuid, actor_id uuid, version integer, minutes integer, approved boolean,
  break_minutes integer, rejection text, correction text)
language sql stable security invoker set search_path='' as $$
  select d.*,v.break_minutes,r.reason,v.reason
  from public.list_work_order_time_for_review(
    p_organization_id,p_project_id,p_action_id,p_work_date,p_after_actor_id
  ) d
  join public.work_order_time_versions v on v.id=d.time_id
  left join public.work_order_time_rejections r on r.time_id=d.time_id
  order by d.actor_id
$$;
revoke all on function public.list_work_order_time_decisions(uuid,uuid,uuid,date,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.list_work_order_time_decisions(uuid,uuid,uuid,date,uuid) to authenticated;

-- One consistent, read-only snapshot for an explicitly selected job. No price lookup or draft.
create function public.get_work_order_usage(
  p_organization_id uuid,p_project_id uuid,p_action_id uuid
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or private.can_manage_project(p_project_id) is not true
    or private.can_read_work_order(p_action_id) is not true or not exists (
      select 1 from public.work_orders w where w.action_id=p_action_id
        and w.organization_id=p_organization_id and w.project_id=p_project_id
    ) then raise exception 'Job usage unavailable' using errcode='42501'; end if;
  with daily as (
    select distinct on (t.actor_id,t.work_date) t.id,t.minutes,t.break_minutes
    from public.work_order_time_versions t
    where t.action_id=p_action_id and t.project_id=p_project_id and t.organization_id=p_organization_id
    order by t.actor_id,t.work_date,t.version desc
  ), time_totals as (
    select coalesce(sum(d.minutes) filter (where a.time_id is not null),0) approved,
      coalesce(sum(d.minutes) filter (where a.time_id is null and r.time_id is null),0) pending,
      coalesce(sum(d.minutes) filter (where r.time_id is not null),0) rejected,
      coalesce(sum(d.break_minutes) filter (where r.time_id is null),0) breaks
    from daily d left join public.work_order_time_approvals a on a.time_id=d.id
    left join public.work_order_time_rejections r on r.time_id=d.id
  ), quantities as (
    select v.material,v.unit,sum(v.quantity_milli) as milli from (
      select distinct on (m.entry_id) m.material,m.unit,m.quantity_milli
      from public.work_order_material_versions m
      where m.action_id=p_action_id and m.project_id=p_project_id and m.organization_id=p_organization_id
      order by m.entry_id,m.version desc
    ) v group by v.material,v.unit having sum(v.quantity_milli)>0
  ), bookings as materialized (
    select b.id,b.starts_on,b.ends_on,b.cancelled_at is not null as cancelled,
      public.read_work_order_equipment_custody(b.organization_id,b.project_id,b.action_id,b.id) as receipt
    from public.work_order_equipment_bookings b
    where b.action_id=p_action_id and b.project_id=p_project_id and b.organization_id=p_organization_id
  )
  select jsonb_build_object(
    'organizationId',p_organization_id,'projectId',p_project_id,'actionId',p_action_id,'title',task.title,
    'estimatedHours',(select p.plan->'estimatedHours' from public.work_order_plan_versions p
      where p.action_id=p_action_id and p.project_id=p_project_id and p.organization_id=p_organization_id
      order by p.version desc limit 1),
    'time',(select to_jsonb(t) from time_totals t),
    'materials',coalesce((select jsonb_agg(to_jsonb(q) order by q.material,q.unit) from quantities q),'[]'::jsonb),
    'equipment',coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'name',b.receipt#>>'{reservation,name}','start',b.starts_on,'end',b.ends_on,
      'cancelled',b.cancelled,'status',b.receipt->>'status',
      'out',b.receipt->'checked_out_at','returned',b.receipt->'returned_at'
    ) order by b.starts_on,b.id) from bookings b),'[]'::jsonb)
  ) into result from public.actions task where task.id=p_action_id and task.project_id=p_project_id;
  if result is null then raise exception 'Job usage unavailable' using errcode='42501'; end if;
  return result;
end $$;
revoke all on function public.get_work_order_usage(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_work_order_usage(uuid,uuid,uuid) to authenticated;

-- Exclude a rejected version only AFTER selecting the latest daily version.
-- Earlier approved versions must never reappear in the totals.
-- Manager-only total for one work order. Corrections replace the prior daily value.
create or replace function public.get_work_order_time_summary(
  p_organization_id uuid, p_project_id uuid, p_action_id uuid
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not private.can_manage_project(p_project_id)
    or not private.can_read_work_order(p_action_id)
    or not exists (
      select 1 from public.work_orders w where w.action_id=p_action_id
        and w.organization_id=p_organization_id and w.project_id=p_project_id
    )
  then raise exception 'Work order time is unavailable' using errcode = '42501'; end if;

  with latest as (
    select distinct on (v.actor_id,v.work_date) v.id,v.actor_id,v.work_date,v.minutes
      from public.work_order_time_versions v
      where v.action_id=p_action_id and v.organization_id=p_organization_id and v.project_id=p_project_id
      order by v.actor_id,v.work_date,v.version desc
  )
  select jsonb_build_object(
    'minutes', coalesce(sum(l.minutes),0),
    'entries', count(*),
    'estimatedHours', (
      select p.plan->'estimatedHours' from public.work_order_plan_versions p
      where p.action_id=p_action_id and p.organization_id=p_organization_id and p.project_id=p_project_id
      order by p.version desc limit 1
    )
  ) into result from latest l
    where not exists (select 1 from public.work_order_time_rejections r where r.time_id=l.id);
  return result;
end $$;
revoke all on function public.get_work_order_time_summary(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_work_order_time_summary(uuid,uuid,uuid) to authenticated;
-- Read the project's task totals in stable pages under the existing manager and task policies.
create or replace function public.list_project_work_order_time_review(
  p_organization_id uuid, p_project_id uuid, p_after_action_id uuid default null
) returns table(action_id uuid, title text, minutes bigint, entries bigint, estimated_hours numeric,
  pending_entries bigint, pending_date date)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not private.can_manage_project(p_project_id) or not exists (
    select 1 from public.projects p where p.id=p_project_id and p.organization_id=p_organization_id
  ) then raise exception 'Project time is unavailable' using errcode = '42501'; end if;

  return query
  with page as (
    select a.id,a.title from public.actions a
    where a.project_id=p_project_id and a.action_type is distinct from 'workflow_followup'
      and (p_after_action_id is null or a.id>p_after_action_id)
    order by a.id limit 100
  )
  select a.id,a.title,coalesce(t.minutes,0),t.entries,p.hours,t.pending_entries,t.pending_date
    from page a
    left join lateral (
      select sum(v.minutes) as minutes,count(*) as entries,
        count(*) filter (where approval.time_id is null) as pending_entries,
        coalesce(
          min(v.work_date) filter (where approval.time_id is null and v.actor_id<>auth.uid()),
          min(v.work_date) filter (where approval.time_id is null)
        ) as pending_date
      from (
        select distinct on (r.actor_id,r.work_date) r.id,r.actor_id,r.work_date,r.minutes
        from public.work_order_time_versions r
        where r.action_id=a.id and r.organization_id=p_organization_id and r.project_id=p_project_id
        order by r.actor_id,r.work_date,r.version desc
      ) v
      left join public.work_order_time_approvals approval on approval.time_id=v.id
      where not exists (select 1 from public.work_order_time_rejections r where r.time_id=v.id)
    ) t on true
    left join lateral (
      select (v.plan->>'estimatedHours')::numeric as hours
      from public.work_order_plan_versions v
      where v.action_id=a.id and v.organization_id=p_organization_id and v.project_id=p_project_id
      order by v.version desc limit 1
    ) p on true
    order by a.id;
end $$;
revoke all on function public.list_project_work_order_time_review(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_project_work_order_time_review(uuid,uuid,uuid) to authenticated;


-- Show the performer where to resume without revealing other workers' decisions.
create function public.next_rejected_work_order_day(
  p_organization_id uuid,p_project_id uuid,p_action_id uuid
) returns date language sql stable security invoker set search_path='' as $$
  select min(v.work_date)
  from public.work_order_time_rejections r
  join public.work_order_time_versions v on v.id=r.time_id
  where v.organization_id=p_organization_id and v.project_id=p_project_id and v.action_id=p_action_id
    and v.actor_id=auth.uid() and not exists (
      select 1 from public.work_order_time_versions later
      where later.action_id=v.action_id and later.actor_id=v.actor_id
        and later.work_date=v.work_date and later.version>v.version
    )
$$;
revoke all on function public.next_rejected_work_order_day(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.next_rejected_work_order_day(uuid,uuid,uuid) to authenticated;

notify pgrst,'reload schema';
