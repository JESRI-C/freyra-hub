-- Synthetic accounts and original metadata on the isolated test database.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
CREATE FUNCTION pg_temp.key(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('f0100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
INSERT INTO auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
 SELECT '00000000-0000-0000-0000-000000000000',pg_temp.key(n),'authenticated','authenticated','photo-room-'||n||'@example.test','',now(),'{"provider":"email"}','{}',now(),now() FROM generate_series(1,3)n;
INSERT INTO public.organizations(id,name,type,country) VALUES(pg_temp.key(10),'Photo room organisation','test','Denmark');
INSERT INTO public.organization_memberships(organization_id,user_id,role) VALUES(pg_temp.key(10),pg_temp.key(1),'owner');
INSERT INTO public.projects(id,organization_id,name) VALUES(pg_temp.key(20),pg_temp.key(10),'Stream protection');
INSERT INTO public.actions(id,project_id,title) VALUES(pg_temp.key(30),pg_temp.key(20),'Boundary fence'),(pg_temp.key(31),pg_temp.key(20),'Other task');
INSERT INTO storage.buckets(id,name,public) VALUES('project-media','project-media',false) ON CONFLICT(id) DO NOTHING;
CREATE FUNCTION pg_temp.payload(job int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('title','Marked fence','description','Municipal inspection','category','field_photo','tags','[]'::jsonb,
 'originalName','fence.jpg','sha256',repeat('a',64),'sizeBytes',8,'mimeType','image/jpeg','capturedAt','2026-12-01T10:00:00Z',
 'capture','{"schema":"freyra.field-photo/v1","originalPosition":{"lat":55,"lng":10},"initialPosition":{"lat":55,"lng":10},"correctionReason":""}'::jsonb,
 'workOrder',jsonb_build_object('schema','freyra.field-photo-work-order/v1','organizationId',pg_temp.key(10),'actionId',pg_temp.key(job),'planVersionId',NULL))
$$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.key(1)::text,true);
SELECT public.initialize_work_order(pg_temp.key(n),pg_temp.key(10),pg_temp.key(20),0,pg_temp.key(n+10)) FROM generate_series(30,31)n;
SELECT lives_ok($$SELECT public.set_work_order_photo_contributor(pg_temp.key(30),'photo-room-2@example.test','municipality')$$,'manager admits municipality to this job');
SELECT lives_ok($$SELECT public.set_work_order_photo_contributor(pg_temp.key(30),'photo-room-3@example.test','site_manager')$$,'manager admits construction supervisor');
SELECT public.set_work_order_photo_checkpoint(pg_temp.key(30),'West bank','before');
SELECT public.set_work_order_photo_checkpoint(pg_temp.key(31),'West bank','after');
SELECT public.set_work_order_photo_checkpoint(pg_temp.key(31),'West bank','during');
SELECT public.set_work_order_photo_checkpoint(pg_temp.key(31),'West bank','during');
SELECT is((SELECT count(*) FROM public.audit_events WHERE entity_id=pg_temp.key(31) AND event_type='work_order.photo_checkpoint_changed' AND actor=pg_temp.key(1)::text),2::bigint,'checkpoint retry produces no extra system event');
SELECT ok(EXISTS(SELECT 1 FROM public.audit_events WHERE entity_id=pg_temp.key(31) AND event_type='work_order.photo_checkpoint_changed' AND source='database_trigger' AND after_data->>'previousPhase'='after' AND after_data->>'phase'='during'),'checkpoint change retains old and new phase');
SELECT throws_ok($$INSERT INTO public.audit_events(project_id,event_type,entity_type,entity_id,title,actor,source) VALUES(pg_temp.key(20),'work_order.photo_access_changed','work_order',pg_temp.key(30),'Forged event',pg_temp.key(1)::text,'database_trigger')$$,'42501',NULL,'direct work-order audit forgery is still rejected');
SELECT is((SELECT count(*) FROM public.list_work_order_photo_series(pg_temp.key(30),true)),2::bigint,'manager sees both grouped phases');
SELECT set_config('request.jwt.claim.sub',pg_temp.key(2)::text,true);
SELECT is((SELECT count(*) FROM public.list_work_order_photo_rooms()),1::bigint,'one assigned photo job');
SELECT is((SELECT count(*) FROM public.list_work_order_photo_series(pg_temp.key(30),true)),1::bigint,'checkpoint hides other job sharing the same checkpoint');
SELECT is((SELECT count(*) FROM public.list_work_order_photo_series(pg_temp.key(30),false)),1::bigint,'case-wide photo report preserves individual job grants');
SELECT is((SELECT phase FROM public.list_work_order_photo_series(pg_temp.key(30),true)),'before','phase is explicit on the visible job');
SELECT throws_ok($$SELECT public.set_work_order_photo_checkpoint(pg_temp.key(30),'West bank','after')$$,'42501',NULL,'municipal contributor cannot change planning context');
SELECT is(public.get_work_order_photo_room(pg_temp.key(30))->>'canUpload','true','municipality can submit a photo');
SELECT ok(NOT private.can_execute_work_order(pg_temp.key(30)),'photo role grants no execution capability');
SELECT throws_ok($$SELECT public.get_work_order_photo_room(pg_temp.key(31))$$,'42501',NULL,'sibling job remains private');
SELECT throws_ok($$SELECT public.set_work_order_photo_contributor(pg_temp.key(30),'photo-room-2@example.test','site_manager')$$,'42501',NULL,'contributor cannot assign roles');
SELECT throws_ok($$SELECT public.begin_field_photo_upload(pg_temp.key(20),pg_temp.key(51),pg_temp.payload(31))$$,'42501',NULL,'cannot submit to sibling job');
SELECT throws_ok($$SELECT public.begin_field_photo_upload(pg_temp.key(20),pg_temp.key(51),pg_temp.payload(30)-'workOrder')$$,'42501',NULL,'cannot submit project-wide original');
SELECT lives_ok($$SELECT public.begin_field_photo_upload(pg_temp.key(20),pg_temp.key(50),pg_temp.payload(30))$$,'starts canonical upload');
SELECT lives_ok($$SELECT public.begin_field_photo_upload(pg_temp.key(20),pg_temp.key(50),pg_temp.payload(30))$$,'retry retains original id');
INSERT INTO storage.objects(id,bucket_id,name,owner_id,metadata) VALUES(pg_temp.key(60),'project-media',
 pg_temp.key(20)::text||'/field-uploads/'||pg_temp.key(50)||'/original',pg_temp.key(2)::text,'{"size":8,"mimetype":"image/jpeg"}');
SELECT lives_ok($$SELECT public.finalize_field_photo_upload(pg_temp.key(20),pg_temp.key(50))$$,'original timestamp, owner and storage object pinned');
SELECT ok(public.can_verify_work_order_contribution(pg_temp.key(20),pg_temp.key(50)),'author can request verification of their photo');
SELECT set_config('request.jwt.claim.sub',pg_temp.key(3)::text,true);
SELECT ok(NOT public.can_verify_work_order_contribution(pg_temp.key(20),pg_temp.key(50)),'supervisor cannot request verification as another photographer');
SELECT is((SELECT count(*) FROM public.list_work_order_photo_entries(pg_temp.key(30),NULL,100)),0::bigint,'gallery excludes unverified originals');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.prepare_field_photo_verification(pg_temp.key(20),pg_temp.key(50),pg_temp.key(2));
SELECT public.complete_field_photo_verification(pg_temp.key(20),pg_temp.key(50),pg_temp.key(2),
 (SELECT lease_id FROM public.field_photo_processing_jobs WHERE upload_id=pg_temp.key(50)),repeat('a',64),8);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.key(3)::text,true);
SELECT is((SELECT contributor_role FROM public.list_work_order_photo_entries(pg_temp.key(30),NULL,100)),'municipality','supervisor sees original municipal provenance');
SELECT is((SELECT e."position"->>'lat' FROM public.list_work_order_photo_entries(pg_temp.key(30),NULL,100)e),'55','gallery retains camera GPS');
SELECT is((SELECT count(*) FROM storage.objects WHERE id=pg_temp.key(60)),1::bigint,'second contributor can open verified original');
SELECT set_config('request.jwt.claim.sub',pg_temp.key(1)::text,true);
SELECT is((SELECT count(*) FROM public.list_work_order_evidence_sources(pg_temp.key(30),pg_temp.key(10),pg_temp.key(20),'task_photo',NULL,20)),1::bigint,'manager can select external original for existing evidence and report flow');
SELECT public.set_work_order_photo_contributor(pg_temp.key(30),'photo-room-2@example.test',NULL);
SELECT public.set_work_order_photo_contributor(pg_temp.key(30),'photo-room-2@example.test',NULL);
SELECT is((SELECT count(*) FROM public.audit_events WHERE entity_id=pg_temp.key(30) AND event_type='work_order.photo_access_changed' AND actor=pg_temp.key(1)::text AND after_data->>'userId'=pg_temp.key(2)::text),2::bigint,'grant and revocation are audited once each');
SELECT ok(EXISTS(SELECT 1 FROM public.audit_events WHERE entity_id=pg_temp.key(30) AND event_type='work_order.photo_access_changed' AND source='database_trigger' AND after_data->>'userId'=pg_temp.key(2)::text AND after_data->>'previousRole'='municipality' AND after_data->'role'='null'::jsonb),'revocation retains the previous role and actor');
SELECT set_config('request.jwt.claim.sub',pg_temp.key(2)::text,true);
SELECT throws_ok($$SELECT public.get_work_order_photo_room(pg_temp.key(30))$$,'42501',NULL,'revoked photographer cannot reopen job');
SELECT ok(NOT public.can_verify_work_order_contribution(pg_temp.key(20),pg_temp.key(50)),'revocation invalidates fresh verification');
SELECT is((SELECT count(*) FROM storage.objects WHERE id=pg_temp.key(60)),0::bigint,'revoked photographer cannot obtain a fresh original URL');
SELECT set_config('request.jwt.claim.sub',pg_temp.key(3)::text,true);
SELECT is((SELECT contributor_role FROM public.list_work_order_photo_entries(pg_temp.key(30),NULL,100)),'municipality','role is pinned independently of later revocation');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
