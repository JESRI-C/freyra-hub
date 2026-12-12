-- Project membership alone cannot revive a withdrawn task attachment.
-- The definer sees hidden withdrawals and the original Storage row. Return only
-- a boolean, never a path, and independently require the current user's scope.
create or replace function private.field_original_current(
  p_project uuid, p_upload uuid, p_sha text
) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and private.can_read_project(p_project) and exists (
    select 1 from public.field_photo_uploads u
    join public.field_photo_receipts r on r.upload_id = u.id and r.project_id = u.project_id
    join storage.objects o on o.id = r.object_id and o.bucket_id = 'project-media'
      and o.name = u.storage_path and o.updated_at = r.object_updated_at
      and (to_jsonb(o)->>'version') is not distinct from r.object_version
      and to_jsonb(o)->>'archived_at' is null and not coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false)
    where u.id = p_upload and u.project_id = p_project and u.received_at is not null
      and u.storage_path = p_project::text || '/field-uploads/' || p_upload::text || '/original'
      and r.status = 'verified' and r.sha256 = p_sha and u.payload->>'sha256' = p_sha
      and r.size_bytes::text = u.payload->>'sizeBytes'
      and u.object_id = r.object_id and u.object_updated_at = r.object_updated_at
      and u.object_version is not distinct from r.object_version
      and (u.captured_action_id is null or private.can_read_work_order(u.captured_action_id))
      and (
        not exists (select 1 from public.work_order_evidence_versions e where e.upload_id = u.id)
        or exists (
          select 1 from public.work_order_evidence_versions e
          where e.upload_id = u.id and e.project_id = u.project_id and e.state = 'attached'
            and private.can_read_work_order(e.action_id)
            and e.original_snapshot->>'sha256' = r.sha256
            and e.original_snapshot->>'uploadId' = u.id::text
            and not exists (select 1 from public.work_order_evidence_versions newer
              where newer.evidence_id = e.evidence_id and newer.version > e.version)
        )
      )
  );
$$;
revoke all on function private.field_original_current(uuid,uuid,text) from public,anon,service_role;
grant execute on function private.field_original_current(uuid,uuid,text) to authenticated;

create policy field_preview_source_current on public.field_photo_previews
  as restrictive for select to authenticated
  using (private.field_original_current(project_id,upload_id,source_sha256));
create policy field_preview_storage_current on storage.objects
  as restrictive for select to authenticated using (
    bucket_id <> 'field-photo-previews' or exists (
      select 1 from public.field_photo_previews p
      where p.storage_path = objects.name and p.object_id = objects.id
        and p.object_updated_at = objects.updated_at
        and p.object_version is not distinct from (to_jsonb(objects)->>'version')
    )
  );

-- Repeat under the session that actually receives the signed preview.
create or replace function public.verify_field_preview(
  p_actor uuid, p_project uuid, p_upload uuid, p_source_sha text, p_preview_sha text
) returns boolean language sql stable security invoker set search_path = '' as $$
  select p_actor is not null and p_actor = auth.uid() and exists (
    select 1 from public.field_photo_previews p
    where p.project_id = p_project and p.upload_id = p_upload
      and p.source_sha256 = p_source_sha and p.sha256 = p_preview_sha
  );
$$;
revoke all on function public.verify_field_preview(uuid,uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.verify_field_preview(uuid,uuid,uuid,text,text) to authenticated;
