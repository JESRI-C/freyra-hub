-- Re-read the immutable version under the caller's existing document, job and
-- submission policies. Never trust a list of photo IDs supplied by the browser.
create or replace function public.verify_job_report_export(
  p_actor uuid, p_org uuid, p_project uuid, p_document uuid, p_revision uuid, p_version integer,
  p_content jsonb
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  version_row public.report_revisions;
  packet public.work_order_submission_versions;
  approval public.work_order_lifecycle_versions;
  pin jsonb;
  originals jsonb;
  observed jsonb;
begin
  if p_actor is null or auth.uid() is distinct from p_actor then
    raise exception 'Rapportgrundlaget er ikke tilgængeligt' using errcode = '42501';
  end if;
  select r.* into version_row from public.report_revisions r
    join public.report_documents d on d.id = r.report_id
    where d.organization_id = p_org and d.project_id = p_project and d.id = p_document
      and r.id = p_revision and r.version = p_version and r.content = p_content;
  pin := version_row.content->'workOrderApproval';
  select * into approval from public.work_order_lifecycle_versions l
    where l.id = (pin->>'reviewId')::uuid and l.organization_id = p_org and l.project_id = p_project
      and l.action_id = (pin->>'actionId')::uuid and l.operation = 'review'
      and l.status = 'approved' and l.review_scope = 'execution_and_documentation';
  select * into packet from public.work_order_submission_versions s
    where s.id = approval.submission_version_id and s.id = (pin->>'submissionId')::uuid
      and s.action_id = approval.action_id and s.organization_id = p_org and s.project_id = p_project
      and s.version = (pin->>'submissionVersion')::integer and s.basis_hash = pin->>'basisHash'
      and s.created_by <> approval.created_by and approval.created_at >= s.created_at
      and (not (pin ? 'executionRevisionId' or pin ? 'executionDataBasis') or
        (s.execution_revision_id = (pin->>'executionRevisionId')::uuid
          and s.snapshot#>>'{execution,values,dataBasis}' = pin->>'executionDataBasis'));
  if packet.id is null or jsonb_typeof(packet.snapshot->'evidence') is distinct from 'array' then
    raise exception 'Rapportgrundlaget er ikke tilgængeligt' using errcode = '42501';
  end if;
  select jsonb_agg(jsonb_build_array('task-original:' || (e->>'id'),
    e#>>'{original_snapshot,sha256}') order by e->>'id') into originals
    from jsonb_array_elements(packet.snapshot->'evidence') e;
  select jsonb_agg(jsonb_build_array(e->>'id', e->>'checksum') order by e->>'id') into observed
    from jsonb_array_elements(version_row.content->'sources') e;
  if originals is null or originals is distinct from observed then
    raise exception 'Originalerne svarer ikke til afleveringen' using errcode = '22023';
  end if;
  return jsonb_build_object('revisionId', version_row.id, 'status', version_row.status,
    'reviewId', approval.id, 'reviewer', approval.created_by, 'reviewedAt', approval.created_at,
    'submissionId', packet.id, 'originalCount', jsonb_array_length(originals));
end $$;
revoke all on function public.verify_job_report_export(uuid,uuid,uuid,uuid,uuid,integer,jsonb)
  from public, anon, service_role;
grant execute on function public.verify_job_report_export(uuid,uuid,uuid,uuid,uuid,integer,jsonb)
  to authenticated;
