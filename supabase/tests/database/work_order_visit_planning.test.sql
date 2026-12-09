BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
CREATE FUNCTION pg_temp.k(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('dd950000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
INSERT INTO auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
 SELECT '00000000-0000-0000-0000-000000000000',pg_temp.k(n),'authenticated','authenticated','synthetic-visit-'||n||'@example.test','',now(),'{"provider":"email"}','{}',now(),now() FROM generate_series(1,4) n;
UPDATE public.profiles SET full_name='Synthetic visit employee' WHERE id=pg_temp.k(2);
INSERT INTO public.organizations(id,name,type,country) VALUES(pg_temp.k(11),'Synthetic visit org','test','Denmark');
INSERT INTO public.organization_memberships(organization_id,user_id,role) SELECT pg_temp.k(11),pg_temp.k(n),'viewer' FROM generate_series(1,4) n;
INSERT INTO public.projects(id,organization_id,name) VALUES(pg_temp.k(21),pg_temp.k(11),'Synthetic visit site');
INSERT INTO public.project_members(project_id,user_id,role) VALUES(pg_temp.k(21),pg_temp.k(1),'project_manager'),(pg_temp.k(21),pg_temp.k(2),'field'),(pg_temp.k(21),pg_temp.k(3),'field');
INSERT INTO public.actions(id,project_id,title) SELECT pg_temp.k(n),pg_temp.k(21),'Synthetic visit '||n FROM generate_series(31,33) n;

CREATE FUNCTION pg_temp.plan_id(a integer,v integer) RETURNS uuid LANGUAGE sql AS $$
 SELECT id FROM public.work_order_plan_versions WHERE action_id=pg_temp.k(a) AND version=v
$$;
CREATE FUNCTION pg_temp.assignment_id(a integer,v integer) RETURNS uuid LANGUAGE sql AS $$
 SELECT id FROM public.work_order_assignment_versions WHERE action_id=pg_temp.k(a) AND version=v
$$;
CREATE FUNCTION pg_temp.assign_visit(a integer, person integer, pv integer, av integer, req integer,
  slot jsonb DEFAULT NULL, seen uuid[] DEFAULT ARRAY[]::uuid[]) RETURNS uuid LANGUAGE sql AS $$
 SELECT public.schedule_work_order_visit(pg_temp.k(11),pg_temp.k(21),pg_temp.k(a),pg_temp.k(person),
   '2026-12-09','2026-12-09',slot,pg_temp.plan_id(a,pv),pg_temp.assignment_id(a,av),
   'Synthetic visit change',seen,pg_temp.k(req))
$$;
CREATE FUNCTION pg_temp.overlaps(a integer, person integer, slot jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.work_order_visit_conflicts(pg_temp.k(11),pg_temp.k(21),pg_temp.k(a),pg_temp.k(person),
   '2026-12-09','2026-12-09',slot)
$$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.k(1)::text,true);
SELECT is((SELECT display_name FROM public.list_work_order_people(pg_temp.k(11),pg_temp.k(21),NULL,50) WHERE user_id=pg_temp.k(2)),
 'Synthetic visit employee','manager can distinguish members in the personnel selector');
SELECT is(private.planner_member_name(pg_temp.k(21),pg_temp.k(4)),NULL::text,'an organization-only viewer is outside the named roster');
SELECT is((SELECT email FROM public.list_work_order_people(pg_temp.k(11),pg_temp.k(21),NULL,50) WHERE user_id=pg_temp.k(2)),
 (SELECT to_jsonb(p)->>'email' FROM public.profiles p WHERE p.id=pg_temp.k(2)),'the planner gets only the existing visibility of email');
SELECT s.id FROM generate_series(31,33) n CROSS JOIN LATERAL public.save_work_order_plan(pg_temp.k(n),pg_temp.k(11),pg_temp.k(21),0,
 '{"schema":"freyra.work-order-plan/v1","title":"Synthetic check","description":"","instructions":"","profile":null,"responsibleId":null,"siteId":null,"watercourseVersionId":null,"locationNote":"","plannedStart":"2026-12-09","plannedEnd":"2026-12-09","priority":null,"plannedMethod":null,"watercourse":null}',
 '',pg_temp.k(n+100)) s;
SELECT lives_ok($$SELECT pg_temp.assign_visit(31,2,1,0,201,'{"start":"09:00","end":"10:00"}')$$,'first visit and employee are saved together');
SELECT is((SELECT item#>>'{candidate_names,0}' FROM public.list_manager_work_orders(pg_temp.k(11),pg_temp.k(21),'all','all',NULL,'',NULL,NULL,NULL,50,NULL) result,
 lateral jsonb_array_elements(result->'items') item WHERE item->>'action_id'=pg_temp.k(31)::text),'Synthetic visit employee','week cards show the same scoped name');
SELECT is(pg_temp.assign_visit(31,2,1,0,201,'{"start":"09:00","end":"10:00"}'),pg_temp.assignment_id(31,1),'retry returns the original assignment');
SELECT is(pg_temp.overlaps(32,2,'{"start":"09:30","end":"10:30"}')->0->>'exact','true','overlapping clock times produce a confirmed conflict');
SELECT is(pg_temp.overlaps(32,2,'{"start":"10:00","end":"10:30"}'),'[]'::jsonb,'adjacent time slots are free');
SELECT is(pg_temp.overlaps(32,3,'{"start":"09:30","end":"10:30"}'),'[]'::jsonb,'another employee has no conflict');
SELECT is(pg_temp.overlaps(32,2,NULL)->0->>'exact','false','a date-only proposal has a possible overlap');
SELECT throws_ok($$SELECT pg_temp.assign_visit(32,2,1,0,202,'{"start":"09:30","end":"10:30"}')$$,'PT409',NULL,'a new unseen booking requires another review');
SELECT is((SELECT count(*)::int FROM public.work_order_plan_versions WHERE action_id=pg_temp.k(32)),1,'failed assignment leaves the original plan intact');
SELECT lives_ok($$SELECT pg_temp.assign_visit(32,2,1,0,202,'{"start":"10:00","end":"11:00"}')$$,'same employee can move to a free time on the same day');
SELECT lives_ok($$SELECT pg_temp.assign_visit(33,2,1,0,203,NULL,ARRAY[pg_temp.plan_id(31,2),pg_temp.plan_id(32,2)])$$,'a planner can accept warned date-only overlap');
SELECT is(pg_temp.overlaps(32,2,'{"start":"14:00","end":"15:00"}')->0->>'exact','false','an existing date-only visit produces a possible overlap');
SELECT lives_ok($$SELECT pg_temp.assign_visit(31,3,2,1,204,'{"start":"09:00","end":"10:00"}')$$,'planner reassigns without creating a redundant plan');
SELECT is((SELECT count(*)::int FROM public.work_order_assignment_versions WHERE action_id=pg_temp.k(31)),2,'both assignment versions remain');
SELECT throws_ok($$SELECT pg_temp.assign_visit(31,2,2,1,205,'{"start":"14:00","end":"15:00"}',ARRAY[pg_temp.plan_id(33,1)])$$,'PT409',NULL,'a stale assignment cannot change the plan');
SELECT is((SELECT count(*)::int FROM public.work_order_plan_versions WHERE action_id=pg_temp.k(31)),2,'stale writes roll back both records');
SELECT throws_ok($$SELECT pg_temp.assign_visit(31,3,2,2,206,'{"start":"10:00","end":"09:00"}')$$,'22023',NULL,'invalid times are rejected');
SELECT set_config('request.jwt.claim.sub',pg_temp.k(2)::text,true);
SELECT is(private.planner_member_name(pg_temp.k(21),pg_temp.k(3)),NULL::text,'staff cannot use the planner lookup for colleague profiles');
SELECT is((SELECT count(*)::int FROM public.list_my_work_orders(NULL,20) WHERE action_id=pg_temp.k(31)),0,'former employee loses the assigned task');
SELECT throws_ok($$SELECT pg_temp.overlaps(32,3,NULL)$$,'42501',NULL,'a field worker cannot inspect the management calendar');
SELECT set_config('request.jwt.claim.sub',pg_temp.k(3)::text,true);
SELECT is((SELECT plan->'visitTime' FROM public.list_my_work_orders(NULL,20) WHERE action_id=pg_temp.k(31) AND can_execute),'{"start":"09:00","end":"10:00"}'::jsonb,'new employee receives the task and its exact time');
SELECT * FROM finish();
ROLLBACK;
