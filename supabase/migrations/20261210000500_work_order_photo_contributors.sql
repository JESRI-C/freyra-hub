-- An authenticated contributor can document one work order without becoming a project member.
CREATE TABLE private.work_order_photo_contributors (
  action_id uuid NOT NULL REFERENCES public.work_orders(action_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contributor_role text NOT NULL CHECK (contributor_role IN ('municipality','site_manager')),
  granted_by uuid NOT NULL REFERENCES auth.users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (action_id,user_id)
);
CREATE INDEX work_order_photo_contributors_user ON private.work_order_photo_contributors(user_id,action_id);
REVOKE ALL ON private.work_order_photo_contributors FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.field_photo_uploads ADD COLUMN contributor_role text
  CHECK (contributor_role IN ('municipality','site_manager'));

CREATE FUNCTION private.set_work_order_photo_contributor(p_action_id uuid,p_email text,p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE project uuid; recipient uuid; previous text;
BEGIN
  SELECT project_id INTO project FROM public.work_orders WHERE action_id=p_action_id;
  IF auth.uid() IS NULL OR project IS NULL OR NOT private.can_manage_project(project) THEN
    RAISE EXCEPTION 'Work order unavailable' USING ERRCODE='42501';
  END IF;
  IF p_role IS NOT NULL AND p_role NOT IN ('municipality','site_manager') THEN
    RAISE EXCEPTION 'Unknown contribution role' USING ERRCODE='22023';
  END IF;
  SELECT id INTO recipient FROM auth.users WHERE lower(email)=lower(btrim(p_email))
    AND email_confirmed_at IS NOT NULL AND deleted_at IS NULL;
  IF recipient IS NULL THEN RAISE EXCEPTION 'Active account unavailable' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('photo-contributor:'||p_action_id||':'||recipient,0));
  SELECT contributor_role INTO previous FROM private.work_order_photo_contributors
    WHERE action_id=p_action_id AND user_id=recipient;
  IF previous IS NOT DISTINCT FROM p_role THEN RETURN; END IF;
  IF p_role IS NULL THEN
    DELETE FROM private.work_order_photo_contributors WHERE action_id=p_action_id AND user_id=recipient;
  ELSE
    INSERT INTO private.work_order_photo_contributors(action_id,user_id,contributor_role,granted_by)
    VALUES(p_action_id,recipient,p_role,auth.uid())
    ON CONFLICT(action_id,user_id) DO UPDATE SET contributor_role=excluded.contributor_role,
      granted_by=excluded.granted_by,granted_at=clock_timestamp();
  END IF;
  INSERT INTO public.audit_events(project_id,event_type,entity_type,entity_id,title,actor,source,after_data)
  VALUES(project,'work_order.photo_access_changed','work_order',p_action_id,'Adgang til fotodokumentation ændret',
    auth.uid()::text,'database_trigger',jsonb_build_object('userId',recipient,'role',p_role,'previousRole',previous));
END $$;

CREATE FUNCTION private.has_work_order_photo_grant(p_action_id uuid,p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM private.work_order_photo_contributors WHERE action_id=p_action_id AND user_id=p_user_id)
$$;
REVOKE ALL ON FUNCTION private.has_work_order_photo_grant(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Serialize admission and revocation for this user and job. Scope and original/plan identity
-- are still validated by the canonical upload, storage and verification procedures.
CREATE FUNCTION private.lock_work_order_photo_grant(p_action_id uuid,p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_action_id IS NULL OR p_user_id IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('photo-contributor:'||p_action_id||':'||p_user_id,0));
 RETURN private.has_work_order_photo_grant(p_action_id,p_user_id);
END $$;
REVOKE ALL ON FUNCTION private.lock_work_order_photo_grant(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.lock_field_photo_verifier(p_project_id uuid,p_upload_id uuid,p_actor_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE action uuid;
BEGIN
  SELECT captured_action_id INTO action FROM public.field_photo_uploads
    WHERE id=p_upload_id AND project_id=p_project_id AND created_by=p_actor_id;
  IF NOT private.lock_work_order_photo_grant(action,p_actor_id) THEN
    PERFORM private.lock_field_photo_actor(p_project_id,p_actor_id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.lock_field_photo_verifier(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.lock_field_photo_verifier(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION private.can_verify_work_order_contribution(p_project_id uuid,p_upload_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
   SELECT 1 FROM public.field_photo_uploads u JOIN private.work_order_photo_contributors g
     ON g.action_id=u.captured_action_id AND g.user_id=u.created_by
   WHERE u.id=p_upload_id AND u.project_id=p_project_id AND u.created_by=auth.uid()
 );
$$;

CREATE FUNCTION private.work_order_contribution_object(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
   SELECT 1 FROM public.field_photo_uploads u JOIN private.work_order_photo_contributors g
     ON g.action_id=u.captured_action_id AND g.user_id=auth.uid()
   WHERE u.storage_path=p_path AND u.received_at IS NOT NULL AND (u.created_by=auth.uid()
     OR EXISTS(SELECT 1 FROM public.field_photo_receipts r WHERE r.upload_id=u.id AND r.status='verified'
       AND r.object_id=u.object_id AND r.sha256=u.payload->>'sha256'))
 );
$$;
REVOKE ALL ON FUNCTION private.work_order_contribution_object(text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.work_order_contribution_object(text) TO authenticated;
CREATE POLICY work_order_photo_contribution_read ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='project-media' AND private.work_order_contribution_object(name));

CREATE FUNCTION private.list_work_order_photo_rooms()
RETURNS TABLE(action_id uuid,project_id uuid,organization_id uuid,title text,project_name text,contributor_role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.action_id,w.project_id,w.organization_id,coalesce(v.plan->>'title',a.title),p.name,g.contributor_role
 FROM private.work_order_photo_contributors g JOIN public.work_orders w ON w.action_id=g.action_id
 JOIN public.actions a ON a.id=w.action_id JOIN public.projects p ON p.id=w.project_id
 LEFT JOIN LATERAL (SELECT plan FROM public.work_order_plan_versions WHERE action_id=w.action_id ORDER BY version DESC LIMIT 1) v ON true
 WHERE g.user_id=auth.uid() ORDER BY p.name,a.title,w.action_id;
$$;

CREATE FUNCTION private.get_work_order_photo_room(p_action_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE room jsonb;
BEGIN
 SELECT jsonb_build_object('actionId',w.action_id,'projectId',w.project_id,'organizationId',w.organization_id,
   'title',coalesce(v.plan->>'title',a.title),'projectName',p.name,'planId',v.id,'scopedContributor',g.user_id IS NOT NULL,
   'canUpload',coalesce(l.status<>'cancelled',true) AND (g.user_id IS NOT NULL
       OR (private.can_contribute_project(w.project_id) AND private.can_execute_work_order(w.action_id))))
 INTO room FROM public.work_orders w JOIN public.actions a ON a.id=w.action_id JOIN public.projects p ON p.id=w.project_id
 LEFT JOIN private.work_order_photo_contributors g ON g.action_id=w.action_id AND g.user_id=auth.uid()
 LEFT JOIN LATERAL (SELECT id,plan FROM public.work_order_plan_versions WHERE action_id=w.action_id ORDER BY version DESC LIMIT 1)v ON true
 LEFT JOIN LATERAL (SELECT status FROM public.work_order_lifecycle_versions WHERE action_id=w.action_id ORDER BY version DESC LIMIT 1)l ON true
 WHERE w.action_id=p_action_id AND auth.uid() IS NOT NULL AND (g.user_id IS NOT NULL OR private.can_read_work_order(w.action_id));
 IF room IS NULL THEN RAISE EXCEPTION 'Work order unavailable' USING ERRCODE='42501'; END IF;
 RETURN room;
END $$;

CREATE FUNCTION private.list_work_order_photo_entries(p_action_id uuid,p_after uuid,p_limit int)
RETURNS TABLE(id uuid,title text,note text,captured_at text,registered_at timestamptz,"position" jsonb,observed_position jsonb,position_note text,
  contributor_id uuid,contributor_name text,contributor_role text,storage_path text,sha256 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM private.get_work_order_photo_room(p_action_id);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid page size' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT u.id,u.payload->>'title',u.payload->>'description',u.payload->>'capturedAt',u.created_at,
   u.payload#>'{capture,originalPosition}',u.payload#>'{capture,initialPosition}',u.payload#>>'{capture,correctionReason}',
   u.created_by,pr.full_name,u.contributor_role,u.storage_path,r.sha256
 FROM public.field_photo_uploads u JOIN public.field_photo_receipts r ON r.upload_id=u.id AND r.project_id=u.project_id
 LEFT JOIN public.profiles pr ON pr.id=u.created_by
 WHERE u.captured_action_id=p_action_id AND (p_after IS NULL OR u.id>p_after) AND r.status='verified'
   AND r.object_id=u.object_id AND r.object_updated_at=u.object_updated_at AND r.object_version IS NOT DISTINCT FROM u.object_version
   AND r.sha256=u.payload->>'sha256' AND r.size_bytes=(u.payload->>'sizeBytes')::bigint
 ORDER BY u.id LIMIT p_limit;
END $$;

CREATE OR REPLACE FUNCTION private.check_field_photo_work_order(p_project_id uuid,p_context jsonb,p_new boolean)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; org uuid; plan_id uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Field photo access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_context) IS DISTINCT FROM 'object'
 OR p_context->>'schema' IS DISTINCT FROM 'freyra.field-photo-work-order/v1'
 OR (p_context-ARRAY['schema','organizationId','actionId','planVersionId'])<>'{}'::jsonb
 OR jsonb_typeof(p_context->'actionId') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_context->'organizationId') IS DISTINCT FROM 'string'
 OR NOT(p_context ? 'planVersionId')
 OR (jsonb_typeof(p_context->'planVersionId') IS DISTINCT FROM 'string' AND p_context->'planVersionId'<>'null'::jsonb)
 THEN RAISE EXCEPTION 'Invalid field photo work order' USING ERRCODE='22023'; END IF;
 BEGIN
  a:=(p_context->>'actionId')::uuid; org:=(p_context->>'organizationId')::uuid; plan_id:=(p_context->>'planVersionId')::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid field photo scope' USING ERRCODE='22023'; END;
 PERFORM pg_advisory_xact_lock(hashtextextended('work-order:'||a::text,0));
 IF NOT private.lock_work_order_photo_grant(a,auth.uid()) THEN
   PERFORM private.lock_work_order_evidence(a,p_project_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.work_orders w WHERE w.action_id=a AND w.organization_id=org AND w.project_id=p_project_id)
 THEN RAISE EXCEPTION 'Field photo work order unavailable' USING ERRCODE='42501'; END IF;
 IF plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.work_order_plan_versions v WHERE v.id=plan_id AND v.action_id=a AND v.organization_id=org AND v.project_id=p_project_id)
 THEN RAISE EXCEPTION 'Field photo plan does not match' USING ERRCODE='22023'; END IF;
 -- A photo records a fact under its captured instructions, even if the plan has
 -- since changed. A new intent after cancellation is refused; an exact previously
 -- accepted intent can resume, provided the actor still has current access.
 IF p_new AND (SELECT v.status FROM public.work_order_lifecycle_versions v WHERE v.action_id=a AND v.organization_id=org AND v.project_id=p_project_id ORDER BY v.version DESC LIMIT 1)='cancelled'
 THEN RAISE EXCEPTION 'A cancelled work order cannot capture a new photo' USING ERRCODE='PT410'; END IF;
END $$;

CREATE OR REPLACE FUNCTION private.guard_field_photo_work_order() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE c jsonb;
BEGIN
 c:=NEW.payload->'workOrder';
 IF NEW.payload ? 'workOrder' THEN
  IF NEW.created_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Field photo actor mismatch' USING ERRCODE='42501'; END IF;
  PERFORM private.check_field_photo_work_order(NEW.project_id,c,true);
  IF (NEW.captured_action_id IS NOT NULL AND NEW.captured_action_id IS DISTINCT FROM (c->>'actionId')::uuid)
  OR (NEW.captured_organization_id IS NOT NULL AND NEW.captured_organization_id IS DISTINCT FROM (c->>'organizationId')::uuid)
  OR (NEW.captured_plan_version_id IS NOT NULL AND NEW.captured_plan_version_id IS DISTINCT FROM (c->>'planVersionId')::uuid)
  THEN RAISE EXCEPTION 'Field photo capture scope mismatch' USING ERRCODE='23514'; END IF;
  NEW.captured_action_id:=(c->>'actionId')::uuid;
  SELECT g.contributor_role INTO NEW.contributor_role FROM private.work_order_photo_contributors g
    WHERE g.action_id=NEW.captured_action_id AND g.user_id=NEW.created_by;
  NEW.captured_organization_id:=(c->>'organizationId')::uuid;
  NEW.captured_plan_version_id:=(c->>'planVersionId')::uuid;
 ELSIF NEW.captured_action_id IS NOT NULL OR NEW.captured_organization_id IS NOT NULL OR NEW.captured_plan_version_id IS NOT NULL THEN
  RAISE EXCEPTION 'Capture context required' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.begin_field_photo_upload(p_project_id uuid,p_upload_id uuid,p_payload jsonb)
RETURNS SETOF public.field_photo_uploads LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved public.field_photo_uploads; capture jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_payload ? 'workOrder' THEN PERFORM private.check_field_photo_work_order(p_project_id,p_payload->'workOrder',false); END IF;
 IF NOT private.has_work_order_photo_grant((p_payload#>>'{workOrder,actionId}')::uuid,auth.uid()) THEN
   PERFORM private.lock_field_photo_actor(p_project_id,auth.uid());
 END IF;
 capture:=p_payload->'capture';
 IF p_upload_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>65536
 OR (p_payload-ARRAY['title','description','category','tags','originalName','sha256','sizeBytes','mimeType','capture','capturedAt','workOrder'])<>'{}'::jsonb
 OR jsonb_typeof(p_payload->'title') IS DISTINCT FROM 'string' OR length(btrim(p_payload->>'title')) NOT BETWEEN 1 AND 160
 OR jsonb_typeof(p_payload->'originalName') IS DISTINCT FROM 'string' OR length(p_payload->>'originalName') NOT BETWEEN 1 AND 255
 OR (p_payload->>'sha256') IS NULL OR (p_payload->>'sha256')!~'^[a-f0-9]{64}$'
 OR jsonb_typeof(p_payload->'sizeBytes') IS DISTINCT FROM 'number' OR (p_payload->>'sizeBytes')!~'^[0-9]+$' OR (p_payload->>'sizeBytes')::bigint NOT BETWEEN 1 AND 52428800
 OR (p_payload->>'mimeType') IS NULL OR (p_payload->>'mimeType')!~'^image/[a-zA-Z0-9.+-]+$'
 OR (p_payload->>'category') IS NULL OR (p_payload->>'category') NOT IN ('field_photo','before_after','document_scan','biodiversity_observation','water_observation','soil_observation','satellite_snapshot')
 OR jsonb_typeof(p_payload->'tags') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'tags')>30
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'tags') t WHERE jsonb_typeof(t)<>'string' OR length(t#>>'{}')>80)
 OR (p_payload->'description' IS NOT NULL AND p_payload->'description'<>'null'::jsonb AND (jsonb_typeof(p_payload->'description')<>'string' OR length(p_payload->>'description')>4000))
 OR jsonb_typeof(capture) IS DISTINCT FROM 'object' OR (capture-ARRAY['schema','originalPosition','initialPosition','correctionReason'])<>'{}'::jsonb
 OR capture->>'schema' IS DISTINCT FROM 'freyra.field-photo/v1'
 OR NOT(capture ? 'originalPosition') OR NOT(capture ? 'initialPosition')
 OR (capture->'originalPosition'<>'null'::jsonb AND NOT private.field_photo_point_valid(capture->'originalPosition'))
 OR (capture->'initialPosition'<>'null'::jsonb AND NOT private.field_photo_point_valid(capture->'initialPosition'))
 OR jsonb_typeof(capture->'correctionReason') IS DISTINCT FROM 'string' OR length(capture->>'correctionReason')>2000
 OR (capture->'originalPosition' IS DISTINCT FROM capture->'initialPosition' AND length(btrim(capture->>'correctionReason'))=0)
 THEN RAISE EXCEPTION 'Invalid field photo intent' USING ERRCODE='22023'; END IF;
 IF p_payload->>'capturedAt' IS NOT NULL THEN PERFORM (p_payload->>'capturedAt')::timestamptz; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('field-photo-upload:'||p_upload_id::text,0));
 SELECT * INTO saved FROM public.field_photo_uploads WHERE id=p_upload_id;
 IF saved.id IS NOT NULL THEN
 IF saved.project_id IS DISTINCT FROM p_project_id OR saved.created_by IS DISTINCT FROM auth.uid() OR saved.payload IS DISTINCT FROM p_payload
 THEN RAISE EXCEPTION 'Field upload request mismatch' USING ERRCODE='22023'; END IF;
 ELSE
 INSERT INTO public.field_photo_uploads(id,project_id,created_by,storage_path,payload)
 VALUES(p_upload_id,p_project_id,auth.uid(),p_project_id::text||'/field-uploads/'||p_upload_id::text||'/original',p_payload) RETURNING * INTO saved;
 END IF;
 RETURN NEXT saved;
END $$;

CREATE OR REPLACE FUNCTION private.finalize_field_photo_upload(p_project_id uuid,p_upload_id uuid)
RETURNS SETOF public.field_photo_uploads LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE intent public.field_photo_uploads; obj storage.objects; p jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO intent FROM public.field_photo_uploads WHERE id=p_upload_id AND project_id=p_project_id;
 IF intent.payload ? 'workOrder' THEN PERFORM private.check_field_photo_work_order(p_project_id,intent.payload->'workOrder',false); END IF;
 IF NOT private.has_work_order_photo_grant((intent.payload#>>'{workOrder,actionId}')::uuid,auth.uid()) THEN
   PERFORM private.lock_field_photo_actor(p_project_id,auth.uid());
 END IF;
 SELECT * INTO intent FROM public.field_photo_uploads WHERE id=p_upload_id AND project_id=p_project_id FOR UPDATE;
 IF intent.id IS NULL OR intent.created_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Field upload access denied' USING ERRCODE='42501'; END IF;
 IF intent.received_at IS NOT NULL THEN RETURN NEXT intent; RETURN; END IF;
 p:=intent.payload;
 SELECT * INTO STRICT obj FROM storage.objects o WHERE bucket_id='project-media' AND name=intent.storage_path
 AND to_jsonb(o)->>'archived_at' IS NULL AND NOT coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false) FOR SHARE;
 IF obj.owner_id IS DISTINCT FROM intent.created_by::text OR obj.metadata->>'size' IS NULL OR obj.metadata->>'size'!~'^[0-9]+$'
 OR (obj.metadata->>'size')::bigint IS DISTINCT FROM (p->>'sizeBytes')::bigint
 OR lower(obj.metadata->>'mimetype') IS DISTINCT FROM lower(p->>'mimeType')
 THEN RAISE EXCEPTION 'Field photo storage binding mismatch' USING ERRCODE='23514'; END IF;
 INSERT INTO public.project_media(id,project_id,title,description,category,source,file_path,url,storage_bucket,mime_type,file_size_bytes,captured_at,metadata,tags,is_report_ready,status)
 VALUES(intent.id,intent.project_id,p->>'title',p->>'description',p->>'category','field_upload',intent.storage_path,'','project-media',p->>'mimeType',(p->>'sizeBytes')::bigint,(p->>'capturedAt')::timestamptz,
 jsonb_build_object('original_name',p->>'originalName','original_sha256',p->>'sha256','field_photo_capture',p->'capture','field_upload_id',intent.id),
 ARRAY(SELECT jsonb_array_elements_text(p->'tags')),false,'uploaded');
 UPDATE public.field_photo_uploads SET received_at=now(),object_id=obj.id,object_version=to_jsonb(obj)->>'version',object_updated_at=obj.updated_at WHERE id=intent.id RETURNING * INTO intent;
 INSERT INTO public.field_photo_processing_jobs(upload_id,project_id) VALUES(intent.id,intent.project_id);
 RETURN NEXT intent;
END $$;

CREATE OR REPLACE FUNCTION private.field_photo_intent_path(p_bucket text,p_path text,p_insert boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE intent public.field_photo_uploads;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_bucket<>'project-media' THEN RETURN NOT p_insert; END IF;
 SELECT * INTO intent FROM public.field_photo_uploads WHERE storage_path=p_path;
 IF NOT p_insert THEN RETURN intent.id IS NULL; END IF;
 IF intent.id IS NOT NULL AND intent.created_by=auth.uid() AND intent.payload ? 'workOrder' THEN
   PERFORM private.check_field_photo_work_order(intent.project_id,intent.payload->'workOrder',false);
 END IF;
 RETURN intent.id IS NOT NULL AND intent.created_by=auth.uid() AND intent.received_at IS NULL AND (private.can_contribute_project(intent.project_id)
   OR private.has_work_order_photo_grant(intent.captured_action_id,auth.uid()));
END $$;

CREATE OR REPLACE FUNCTION public.prepare_field_photo_verification(p_project_id uuid,p_upload_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE intent public.field_photo_uploads; job public.field_photo_processing_jobs; receipt public.field_photo_receipts;
BEGIN
 PERFORM private.lock_field_photo_verifier(p_project_id,p_upload_id,p_actor_id);
 intent:=private.lock_field_photo_object(p_upload_id);
 IF intent.project_id IS DISTINCT FROM p_project_id THEN RAISE EXCEPTION 'Wrong project' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.field_photo_processing_jobs WHERE upload_id=p_upload_id FOR UPDATE;
 IF job.upload_id IS NULL THEN RAISE EXCEPTION 'Missing processing job' USING ERRCODE='23514'; END IF;
 SELECT * INTO receipt FROM public.field_photo_receipts WHERE upload_id=p_upload_id;
 IF receipt.upload_id IS NOT NULL THEN RETURN jsonb_build_object('upload',to_jsonb(intent),'receipt',to_jsonb(receipt),'leaseId',NULL); END IF;
 IF job.lease_until>clock_timestamp() THEN RAISE EXCEPTION 'Verification already running' USING ERRCODE='55P03'; END IF;
 UPDATE public.field_photo_processing_jobs SET lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '90 seconds',attempts=attempts+1,last_error=NULL,updated_at=now() WHERE upload_id=p_upload_id RETURNING * INTO job;
 RETURN jsonb_build_object('upload',to_jsonb(intent),'receipt',NULL,'leaseId',job.lease_id);
END $$;

CREATE OR REPLACE FUNCTION public.complete_field_photo_verification(p_project_id uuid,p_upload_id uuid,p_actor_id uuid,p_lease_id uuid,p_sha256 text,p_size_bytes bigint)
RETURNS SETOF public.field_photo_receipts LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE intent public.field_photo_uploads; job public.field_photo_processing_jobs; receipt public.field_photo_receipts;
BEGIN
 PERFORM private.lock_field_photo_verifier(p_project_id,p_upload_id,p_actor_id);
 intent:=private.lock_field_photo_object(p_upload_id);
 IF intent.project_id IS DISTINCT FROM p_project_id THEN RAISE EXCEPTION 'Wrong project' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.field_photo_processing_jobs WHERE upload_id=p_upload_id FOR UPDATE;
 SELECT * INTO receipt FROM public.field_photo_receipts WHERE upload_id=p_upload_id;
 IF receipt.upload_id IS NOT NULL THEN
 IF receipt.sha256 IS DISTINCT FROM p_sha256 OR receipt.size_bytes IS DISTINCT FROM p_size_bytes THEN RAISE EXCEPTION 'Receipt conflict' USING ERRCODE='23514'; END IF;
 RETURN NEXT receipt; RETURN; END IF;
 IF p_lease_id IS NULL OR job.lease_id IS DISTINCT FROM p_lease_id OR job.lease_until<clock_timestamp() THEN RAISE EXCEPTION 'Verification lease expired' USING ERRCODE='40001'; END IF;
 IF p_sha256 IS NULL OR p_sha256!~'^[a-f0-9]{64}$' OR p_size_bytes IS DISTINCT FROM (intent.payload->>'sizeBytes')::bigint THEN RAISE EXCEPTION 'Invalid byte verification' USING ERRCODE='22023'; END IF;
 INSERT INTO public.field_photo_receipts(upload_id,project_id,object_id,object_version,object_updated_at,sha256,size_bytes,status,verified_by)
 VALUES(p_upload_id,p_project_id,intent.object_id,intent.object_version,intent.object_updated_at,p_sha256,p_size_bytes,
 CASE WHEN p_sha256=intent.payload->>'sha256' THEN 'verified' ELSE 'hash_mismatch' END,p_actor_id) RETURNING * INTO receipt;
 UPDATE public.field_photo_processing_jobs SET lease_id=NULL,lease_until=NULL,last_error=NULL,updated_at=now() WHERE upload_id=p_upload_id;
 RETURN NEXT receipt;
END $$;

CREATE FUNCTION public.set_work_order_photo_contributor(p_action_id uuid,p_email text,p_role text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.set_work_order_photo_contributor(p_action_id,p_email,p_role) $$;
REVOKE ALL ON FUNCTION private.set_work_order_photo_contributor(uuid,text,text),public.set_work_order_photo_contributor(uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.set_work_order_photo_contributor(uuid,text,text),public.set_work_order_photo_contributor(uuid,text,text) TO authenticated;

CREATE FUNCTION public.can_verify_work_order_contribution(p_project_id uuid,p_upload_id uuid) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.can_verify_work_order_contribution(p_project_id,p_upload_id) $$;
REVOKE ALL ON FUNCTION private.can_verify_work_order_contribution(uuid,uuid),public.can_verify_work_order_contribution(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.can_verify_work_order_contribution(uuid,uuid),public.can_verify_work_order_contribution(uuid,uuid) TO authenticated;

CREATE FUNCTION public.list_work_order_photo_rooms() RETURNS TABLE(action_id uuid,project_id uuid,organization_id uuid,title text,project_name text,contributor_role text)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.list_work_order_photo_rooms() $$;
REVOKE ALL ON FUNCTION private.list_work_order_photo_rooms(),public.list_work_order_photo_rooms() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.list_work_order_photo_rooms(),public.list_work_order_photo_rooms() TO authenticated;

CREATE FUNCTION public.get_work_order_photo_room(p_action_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.get_work_order_photo_room(p_action_id) $$;
REVOKE ALL ON FUNCTION private.get_work_order_photo_room(uuid),public.get_work_order_photo_room(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.get_work_order_photo_room(uuid),public.get_work_order_photo_room(uuid) TO authenticated;

CREATE FUNCTION public.list_work_order_photo_entries(p_action_id uuid,p_after uuid,p_limit int) RETURNS TABLE(id uuid,title text,note text,captured_at text,registered_at timestamptz,"position" jsonb,observed_position jsonb,position_note text,contributor_id uuid,contributor_name text,contributor_role text,storage_path text,sha256 text)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.list_work_order_photo_entries(p_action_id,p_after,p_limit) $$;
REVOKE ALL ON FUNCTION private.list_work_order_photo_entries(uuid,uuid,int),public.list_work_order_photo_entries(uuid,uuid,int) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.list_work_order_photo_entries(uuid,uuid,int),public.list_work_order_photo_entries(uuid,uuid,int) TO authenticated;

CREATE FUNCTION private.list_work_order_photo_contributors(p_action_id uuid)
RETURNS TABLE(email text,contributor_role text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.work_orders w WHERE w.action_id=p_action_id AND private.can_manage_project(w.project_id))
 THEN RAISE EXCEPTION 'Work order unavailable' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT u.email::text,g.contributor_role FROM private.work_order_photo_contributors g
 JOIN auth.users u ON u.id=g.user_id WHERE g.action_id=p_action_id ORDER BY u.email;
END $$;
CREATE FUNCTION public.list_work_order_photo_contributors(p_action_id uuid)
RETURNS TABLE(email text,contributor_role text) LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM private.list_work_order_photo_contributors(p_action_id);
$$;
REVOKE ALL ON FUNCTION private.list_work_order_photo_contributors(uuid),public.list_work_order_photo_contributors(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.list_work_order_photo_contributors(uuid),public.list_work_order_photo_contributors(uuid) TO authenticated;
