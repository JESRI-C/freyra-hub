ALTER TABLE private.work_order_photo_contributors ENABLE ROW LEVEL SECURITY;

-- Keep the existing PostgREST lease-conflict response when overloading the
-- verification check for a scoped contributor.
DO $$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.complete_field_photo_verification(uuid,uuid,uuid,uuid,text,bigint)'::regprocedure) INTO definition;
 IF position('ERRCODE=''40001''' in definition)>0 THEN
   EXECUTE replace(definition,'ERRCODE=''40001''','ERRCODE=''PT409'', DETAIL=''freyra.lease_conflict''');
 END IF;
END $$;

-- Finalization pins a storage object and then the first observation position in the
-- existing media tables. The narrow exception covers only this user's pending
-- upload, when its current contributor grant and exact canonical path still match.
CREATE FUNCTION private.pending_work_order_photo_contribution(p_project_id uuid,p_upload_id uuid,p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.field_photo_uploads u JOIN private.work_order_photo_contributors g
     ON g.action_id=u.captured_action_id AND g.user_id=u.created_by
   WHERE u.id=p_upload_id AND u.project_id=p_project_id AND u.created_by=auth.uid()
     AND u.received_at IS NULL AND (p_path IS NULL OR u.storage_path=p_path)
 );
$$;
REVOKE ALL ON FUNCTION private.pending_work_order_photo_contribution(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.capture_field_photo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE capture jsonb; original jsonb; initial jsonb; object_row storage.objects;
BEGIN
 IF TG_OP<>'INSERT' THEN
 IF OLD.metadata #>> '{field_photo_capture,schema}'='freyra.field-photo/v1' THEN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Field photo original cannot be deleted' USING ERRCODE='23514'; END IF;
 IF (to_jsonb(NEW)-ARRAY['title','description','tags','status','is_report_ready','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['title','description','tags','status','is_report_ready','updated_at']) THEN RAISE EXCEPTION 'Field photo original is immutable; use position history' USING ERRCODE='23514'; END IF;
 ELSIF TG_OP='UPDATE' AND NEW.metadata ? 'field_photo_capture' THEN RAISE EXCEPTION 'Historical capture provenance cannot be invented' USING ERRCODE='23514'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
 END IF;
 capture:=NEW.metadata->'field_photo_capture';
 IF capture IS NULL THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR (NOT private.can_contribute_project(NEW.project_id) AND NOT private.pending_work_order_photo_contribution(NEW.project_id,NEW.id,NEW.file_path)) THEN RAISE EXCEPTION 'Field photo access denied' USING ERRCODE='42501'; END IF;
 IF NEW.storage_bucket<>'project-media' OR NEW.source<>'field_upload' OR NEW.mime_type NOT LIKE 'image/%'
 OR capture->>'schema' IS DISTINCT FROM 'freyra.field-photo/v1' OR NEW.metadata->>'original_sha256' !~ '^[a-f0-9]{64}$' OR NEW.metadata->>'original_sha256' IS NULL
 OR NOT(capture ? 'originalPosition') OR NOT(capture ? 'initialPosition') THEN RAISE EXCEPTION 'Invalid field photo capture' USING ERRCODE='22023'; END IF;
 original:=capture->'originalPosition';initial:=capture->'initialPosition';
 IF (original<>'null'::jsonb AND NOT private.field_photo_point_valid(original)) OR (initial<>'null'::jsonb AND NOT private.field_photo_point_valid(initial)) THEN RAISE EXCEPTION 'Invalid original or observation point' USING ERRCODE='22023'; END IF;
 IF initial IS DISTINCT FROM original AND (jsonb_typeof(capture->'correctionReason') IS DISTINCT FROM 'string' OR length(btrim(capture->>'correctionReason')) NOT BETWEEN 1 AND 2000) THEN RAISE EXCEPTION 'A position correction needs a reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO object_row FROM storage.objects WHERE bucket_id='project-media' AND name=NEW.file_path FOR SHARE;
 IF object_row.id IS NULL OR (object_row.metadata->>'size')::bigint IS DISTINCT FROM NEW.file_size_bytes THEN RAISE EXCEPTION 'Field original storage object missing or size mismatch' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('field-photo-policy:'||NEW.project_id::text,0));
 NEW.lat:=(original->>'lat')::double precision;NEW.lng:=(original->>'lng')::double precision;
 NEW.metadata:=jsonb_set(NEW.metadata,'{field_photo_capture}',capture||jsonb_build_object('receivedAt',now(),'actorId',auth.uid(),'storageObjectId',object_row.id,'hashStatus','uploader_declared'));
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.validate_field_photo_position() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE photo public.project_media; policy public.field_photo_policy_versions; latest integer; original jsonb; point jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Photo position history is immutable' USING ERRCODE='23514'; END IF;
 IF auth.uid() IS NULL OR NEW.created_by IS DISTINCT FROM auth.uid() THEN
 RAISE EXCEPTION 'Photo position access denied' USING ERRCODE='42501'; END IF;
 IF NOT private.can_contribute_project(NEW.project_id) THEN
   IF NEW.version<>1 OR NEW.request_id IS DISTINCT FROM NEW.media_id OR
      NOT private.pending_work_order_photo_contribution(NEW.project_id,NEW.media_id,NULL) THEN
     RAISE EXCEPTION 'Photo position access denied' USING ERRCODE='42501';
   END IF;
 END IF;
 SELECT * INTO photo FROM public.project_media WHERE id=NEW.media_id AND project_id=NEW.project_id;
 IF photo.id IS NULL OR photo.metadata #>> '{field_photo_capture,schema}' IS DISTINCT FROM 'freyra.field-photo/v1'
 OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=NEW.project_id AND organization_id=NEW.organization_id) THEN
 RAISE EXCEPTION 'Photo original is not available in project' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('field-photo-policy:'||NEW.project_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('field-photo-position:'||NEW.media_id::text,0));
 SELECT max(version) INTO latest FROM public.field_photo_position_versions WHERE media_id=NEW.media_id;
 IF NEW.version<>coalesce(latest,0)+1 THEN RAISE EXCEPTION 'Photo position conflict' USING ERRCODE='PT409',DETAIL='freyra.version_conflict'; END IF;
 SELECT * INTO policy FROM public.field_photo_policy_versions WHERE project_id=NEW.project_id ORDER BY version DESC LIMIT 1;
 NEW.policy_version:=coalesce(policy.version,0); NEW.radius_m:=coalesce(policy.radius_m,50);
 original:=photo.metadata #> '{field_photo_capture,originalPosition}'; point:=jsonb_build_object('lat',NEW.lat,'lng',NEW.lng);
 IF NOT private.field_photo_point_valid(point) THEN RAISE EXCEPTION 'Invalid photo point' USING ERRCODE='22023'; END IF;
 IF original IS NULL OR original='null'::jsonb THEN NEW.distance_m:=NULL; NEW.status:='manual_unverified';
 ELSE NEW.distance_m:=private.field_photo_distance(original,point); NEW.status:=CASE WHEN NEW.distance_m>NEW.radius_m THEN 'needs_review' ELSE 'within_limit' END; END IF;
 NEW.created_at:=now(); RETURN NEW;
END $$;
