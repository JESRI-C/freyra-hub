-- Unbound project photos remain available. A photo explicitly captured on another job
-- must not be suggested or attached, including through the general project-photo picker.
-- Leave older packets intact and allow a mistaken historical link to be withdrawn.
alter table public.work_order_evidence_versions
  add constraint attached_original_job_matches check (
    state <> 'attached' or not (original_snapshot ? 'workOrder') or (
      lower(original_snapshot#>>'{workOrder,actionId}') is not distinct from action_id::text
      and lower(original_snapshot#>>'{workOrder,organizationId}') is not distinct from organization_id::text
    )
  ) not valid;

do $migration$
declare
  definition text := pg_get_functiondef(
    'public.list_work_order_evidence_sources(uuid,uuid,uuid,text,uuid,integer)'::regprocedure
  );
  original text := $old$WHERE r.project_id=p_project_id AND r.status='verified' AND (p_after_id IS NULL OR r.upload_id>p_after_id)$old$;
  replacement text := $new$WHERE r.project_id=p_project_id AND r.status='verified'
    AND (NOT (u.payload ? 'workOrder') OR (
      lower(u.payload#>>'{workOrder,actionId}')=p_action_id::text AND
      lower(u.payload#>>'{workOrder,organizationId}')=p_organization_id::text))
    AND (p_after_id IS NULL OR r.upload_id>p_after_id)$new$;
begin
  if position(original in definition)=0 then raise exception 'Unexpected work order photo source definition'; end if;
  execute replace(definition,original,replacement);
end $migration$;
