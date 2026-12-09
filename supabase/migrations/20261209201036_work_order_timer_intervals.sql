-- Exact field visits; existing time versions remain the ledger for daily totals and approvals.
create table public.work_order_timer_intervals (
  id uuid primary key,
  action_id uuid not null,
  organization_id uuid not null,
  project_id uuid not null,
  actor_id uuid not null default auth.uid() references auth.users(id),
  started_at timestamptz not null default statement_timestamp(),
  stopped_at timestamptz check (stopped_at >= started_at),
  foreign key (action_id, organization_id, project_id)
    references public.work_orders(action_id, organization_id, project_id)
);
create unique index work_order_one_open_timer on public.work_order_timer_intervals
  (action_id, actor_id) where stopped_at is null;
create index work_order_timer_history on public.work_order_timer_intervals
  (action_id, actor_id, started_at desc);

alter table public.work_order_timer_intervals enable row level security;
revoke all on public.work_order_timer_intervals from public, anon, authenticated, service_role;
grant select, insert(id, action_id, organization_id, project_id), update(stopped_at)
  on public.work_order_timer_intervals to authenticated;
create policy timer_read on public.work_order_timer_intervals for select to authenticated
  using (actor_id = (select auth.uid()) and private.can_read_work_order(action_id));
create policy timer_start on public.work_order_timer_intervals for insert to authenticated
  with check (actor_id = (select auth.uid()) and private.can_execute_work_order(action_id));
create policy timer_stop on public.work_order_timer_intervals for update to authenticated
  using (actor_id = (select auth.uid()) and private.can_execute_work_order(action_id))
  with check (actor_id = (select auth.uid()) and private.can_execute_work_order(action_id));
create trigger reject_cancelled_timer before insert on public.work_order_timer_intervals
  for each row execute function private.reject_cancelled_work_order_usage();

create function private.book_stopped_work_order_timer() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  segment_start timestamptz := old.started_at;
  segment_end timestamptz;
  work_day date;
  elapsed_minutes integer;
  previous public.work_order_time_versions%rowtype;
begin
  -- A delayed or concurrent retry of a successful stop never reopens or books the visit twice.
  if old.stopped_at is not null then return old; end if;
  if new.stopped_at is null or new.stopped_at < old.started_at then
    raise exception 'Invalid stop time' using errcode = '22023';
  end if;
  new.stopped_at := least(new.stopped_at, statement_timestamp());
  while segment_start < new.stopped_at loop
    work_day := (segment_start at time zone 'Europe/Copenhagen')::date;
    segment_end := least(new.stopped_at, (work_day + 1)::timestamp at time zone 'Europe/Copenhagen');
    elapsed_minutes := round(extract(epoch from (segment_end - segment_start)) / 60)::integer;
    if elapsed_minutes > 0 then
      -- Serialize with the existing validation trigger and manual edits of the same ledger.
      perform pg_advisory_xact_lock(hashtextextended(
        'work-order-time:' || old.action_id || ':' || old.actor_id || ':' || work_day, 0));
      select * into previous from public.work_order_time_versions v
        where v.action_id = old.action_id and v.actor_id = old.actor_id and v.work_date = work_day
        order by v.version desc limit 1;
      if coalesce(previous.minutes, 0) + elapsed_minutes > 1440 then
        raise exception 'Daily time limit exceeded' using errcode = 'PT409', detail = 'freyra.time_limit';
      end if;
      insert into public.work_order_time_versions
        (id, action_id, organization_id, project_id, work_date, minutes, version, reason)
      values (gen_random_uuid(), old.action_id, old.organization_id, old.project_id, work_day,
        coalesce(previous.minutes, 0) + elapsed_minutes, coalesce(previous.version, 0) + 1,
        'Start/stop · ' || elapsed_minutes || ' min.');
    end if;
    segment_start := segment_end;
  end loop;
  return new;
end
$$;
revoke all on function private.book_stopped_work_order_timer() from public, anon, authenticated, service_role;
create trigger book_stopped_timer before update on public.work_order_timer_intervals
  for each row execute function private.book_stopped_work_order_timer();
