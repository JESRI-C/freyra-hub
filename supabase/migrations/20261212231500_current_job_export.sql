-- Retain the immutable snapshot check, and add live checks every time bytes
-- are about to leave the workspace. The older function is no longer an RPC.
alter function public.verify_job_report_export(uuid,uuid,uuid,uuid,uuid,integer,jsonb)
  set schema private;

create function public.verify_job_report_export(
  p_actor uuid, p_org uuid, p_project uuid, p_document uuid, p_revision uuid, p_version integer,
  p_content jsonb
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  proof jsonb;
  packet public.work_order_submission_versions;
  item jsonb;
  current_original jsonb;
  current_job public.work_order_lifecycle_versions;
begin
  proof := private.verify_job_report_export(p_actor,p_org,p_project,p_document,p_revision,p_version,p_content);
  select * into packet from public.work_order_submission_versions
    where id = (proof->>'submissionId')::uuid and organization_id = p_org and project_id = p_project;
  select * into current_job from public.work_order_lifecycle_versions
    where action_id = packet.action_id and organization_id = p_org and project_id = p_project
    order by version desc limit 1;
  -- The server's immutable job report is a draft. The review covers work
  -- and documentation only. It cannot certify a professional conclusion.
  if packet.id is null or proof->>'status' is distinct from 'draft'
    or current_job.id is distinct from (proof->>'reviewId')::uuid
    or current_job.status is distinct from 'approved' or current_job.blocked is distinct from false
    or exists (select 1 from public.work_order_submission_versions newer
      where newer.action_id = packet.action_id and newer.version > packet.version)
    or packet.basis_hash is distinct from encode(sha256(convert_to(packet.snapshot::text,'UTF8')),'hex')
    or jsonb_array_length(packet.snapshot->'evidence') not between 1 and 100
    or (select count(distinct e->>'id') from jsonb_array_elements(packet.snapshot->'evidence') e)
       <> jsonb_array_length(packet.snapshot->'evidence') then
    raise exception 'Afleveringen er ikke længere godkendt' using errcode = '42501';
  end if;
  for item in select value from jsonb_array_elements(packet.snapshot->'evidence') loop
    current_original := private.work_order_evidence_original(
      (item->>'id')::uuid,packet.action_id,p_org,p_project);
    if current_original->>'actorId' is distinct from p_actor::text
      or current_original->'original' is distinct from item->'original_snapshot'
      or not exists (
        select 1 from public.work_order_evidence_versions ev
        where ev.id::text = item->>'id' and ev.organization_id=p_org and ev.project_id=p_project
          and ev.action_id=packet.action_id and ev.state='attached'
          and ev.version::text=item->>'version' and ev.evidence_id::text=item->>'evidence_id'
          and ev.observation_version_id::text=item->>'observation_version_id'
          and ev.upload_id::text=item->>'upload_id'
          and ev.original_snapshot->>'uploadId'=ev.upload_id::text
          and ev.original_snapshot->>'sha256' ~ '^[0-9a-f]{64}$'
          and private.field_original_current(p_project,ev.upload_id,ev.original_snapshot->>'sha256')
          and not exists (select 1 from public.work_order_evidence_versions newer
            where newer.evidence_id=ev.evidence_id and newer.version>ev.version)
      ) then
      raise exception 'Originalen kan ikke længere bekræftes' using errcode = '42501';
    end if;
  end loop;
  return proof || jsonb_build_object('actor',p_actor,'basisHash',packet.basis_hash);
end $$;
revoke all on function public.verify_job_report_export(uuid,uuid,uuid,uuid,uuid,integer,jsonb)
  from public,anon,service_role;
grant execute on function public.verify_job_report_export(uuid,uuid,uuid,uuid,uuid,integer,jsonb)
  to authenticated;
