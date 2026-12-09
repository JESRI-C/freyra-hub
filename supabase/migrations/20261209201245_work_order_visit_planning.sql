-- Preserve the existing plan contract, including old plan versions without visit times.
ALTER FUNCTION private.validate_work_order_plan(jsonb) RENAME TO validate_work_order_plan_without_visit_time;
CREATE FUNCTION private.validate_work_order_plan(p jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE t jsonb := p->'visitTime';
BEGIN
  PERFORM private.validate_work_order_plan_without_visit_time(p-'visitTime');
  IF p ? 'visitTime' AND (
      jsonb_typeof(t) IS DISTINCT FROM 'object' OR NOT (t ?& ARRAY['start','end'])
      OR t-ARRAY['start','end'] <> '{}'::jsonb
      OR jsonb_typeof(t->'start') IS DISTINCT FROM 'string' OR jsonb_typeof(t->'end') IS DISTINCT FROM 'string'
      OR (t->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR (t->>'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR p->>'plannedStart' IS NULL OR p->>'plannedEnd' IS NULL
      OR (p->>'plannedStart' = p->>'plannedEnd' AND t->>'end' <= t->>'start')
  ) THEN RAISE EXCEPTION 'Invalid planned visit time' USING ERRCODE='22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION private.validate_work_order_plan(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.validate_work_order_plan(jsonb) TO authenticated;

-- Only actual, current assignments in projects the planner manages count as other visits.
CREATE FUNCTION public.work_order_visit_conflicts(
  p_organization_id uuid, p_project_id uuid, p_action_id uuid, p_person_id uuid,
  p_start_day date, p_end_day date, p_visit_time jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.can_manage_project(p_project_id) OR NOT EXISTS (
    SELECT 1 FROM public.work_orders w WHERE w.action_id=p_action_id AND w.project_id=p_project_id
      AND w.organization_id=p_organization_id
  ) THEN RAISE EXCEPTION 'Work order is unavailable' USING ERRCODE='42501'; END IF;
  RETURN (
    WITH visits AS (
      SELECT w.action_id,p.name AS project_name,v.id AS plan_id,v.plan->>'title' AS title,
        v.planned_start AS start_day,v.planned_end AS end_day,v.plan->'visitTime' AS visit_time
      FROM public.projects p
      JOIN public.work_orders w ON w.project_id=p.id AND w.organization_id=p_organization_id
      CROSS JOIN LATERAL (SELECT q.* FROM public.work_order_plan_versions q
        WHERE q.action_id=w.action_id ORDER BY q.version DESC LIMIT 1) v
      CROSS JOIN LATERAL (SELECT q.* FROM public.work_order_assignment_versions q
        WHERE q.action_id=w.action_id ORDER BY q.version DESC LIMIT 1) a
      LEFT JOIN LATERAL (SELECT q.status FROM public.work_order_lifecycle_versions q
        WHERE q.action_id=w.action_id ORDER BY q.version DESC LIMIT 1) l ON true
      WHERE p.organization_id=p_organization_id AND private.can_manage_project(p.id)
        AND w.action_id<>p_action_id AND v.id=a.plan_version_id
        AND coalesce(l.status,'draft') NOT IN ('cancelled','performed','submitted','approved')
        AND (a.mode IN ('person','group') AND p_person_id=ANY(a.candidate_user_ids)
          OR a.mode='pool' AND a.claimed_by=p_person_id)
        AND v.planned_start<=p_end_day AND v.planned_end>=p_start_day
    ), conflicting_visits AS (
      SELECT v.*, (v.visit_time IS NOT NULL AND p_visit_time IS NOT NULL) AS exact
      FROM visits v WHERE v.visit_time IS NULL OR p_visit_time IS NULL OR (
        v.start_day + (v.visit_time->>'start')::time < p_end_day + (p_visit_time->>'end')::time AND
        v.end_day + (v.visit_time->>'end')::time > p_start_day + (p_visit_time->>'start')::time)
    )
    SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.start_day,o.action_id),'[]'::jsonb) FROM conflicting_visits o
  );
END $$;
REVOKE ALL ON FUNCTION public.work_order_visit_conflicts(uuid,uuid,uuid,uuid,date,date,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.work_order_visit_conflicts(uuid,uuid,uuid,uuid,date,date,jsonb) TO authenticated;

-- One transaction advances the calendar and the employee's real assignment together.
CREATE FUNCTION public.schedule_work_order_visit(
  p_organization_id uuid,p_project_id uuid,p_action_id uuid,p_person_id uuid,
  p_start_day date,p_end_day date,p_visit_time jsonb,p_plan_id uuid,p_assignment_id uuid,
  p_reason text,p_seen_plan_ids uuid[],p_request_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  base public.work_order_plan_versions;
  assignment_version integer := 0;
  new_plan jsonb;
  saved_plan_id uuid;
  saved_assignment_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT private.can_manage_project(p_project_id) THEN
    RAISE EXCEPTION 'Work order is unavailable' USING ERRCODE='42501';
  END IF;
  IF p_start_day IS NULL OR p_end_day IS NULL OR p_start_day>p_end_day OR p_person_id IS NULL
    OR p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 2000
    OR p_seen_plan_ids IS NULL OR array_position(p_seen_plan_ids,NULL::uuid) IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid visit' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('work-order-visit:'||p_organization_id::text||':'||p_person_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('work-order:'||p_action_id::text,0));
  SELECT * INTO base FROM public.work_order_plan_versions v WHERE v.id=p_plan_id
    AND v.action_id=p_action_id AND v.project_id=p_project_id AND v.organization_id=p_organization_id;
  IF base.id IS NULL THEN RAISE EXCEPTION 'Unknown base plan' USING ERRCODE='PT409'; END IF;
  IF p_assignment_id IS NOT NULL THEN
    SELECT q.version INTO assignment_version FROM public.work_order_assignment_versions q WHERE q.id=p_assignment_id
      AND q.action_id=p_action_id AND q.project_id=p_project_id AND q.organization_id=p_organization_id;
    IF assignment_version IS NULL THEN RAISE EXCEPTION 'Unknown base assignment' USING ERRCODE='PT409'; END IF;
  END IF;
  new_plan := (base.plan-'visitTime') || jsonb_build_object('plannedStart',p_start_day,'plannedEnd',p_end_day);
  IF p_visit_time IS NOT NULL THEN new_plan := new_plan || jsonb_build_object('visitTime',p_visit_time); END IF;
  PERFORM private.validate_work_order_plan(new_plan);
  -- On retry, the two existing versioned commands verify request identity and content.
  IF NOT EXISTS (SELECT 1 FROM public.work_order_assignment_versions a
      WHERE a.project_id=p_project_id AND a.request_id=p_request_id) THEN
    IF EXISTS (SELECT 1 FROM public.work_order_plan_versions v WHERE v.action_id=p_action_id AND v.version>base.version)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.work_order_visit_conflicts(
        p_organization_id,p_project_id,p_action_id,p_person_id,p_start_day,p_end_day,p_visit_time)) c
        WHERE NOT ((c->>'plan_id')::uuid = ANY(p_seen_plan_ids))) THEN
      RAISE EXCEPTION 'The visit or other assignments have changed' USING ERRCODE='PT409';
    END IF;
  END IF;
  saved_plan_id := base.id;
  IF new_plan IS DISTINCT FROM base.plan THEN
    SELECT s.id INTO STRICT saved_plan_id FROM public.save_work_order_plan(
      p_action_id,p_organization_id,p_project_id,base.version,new_plan,p_reason,p_request_id) s;
  END IF;
  SELECT s.id INTO STRICT saved_assignment_id FROM public.configure_work_order_assignment(
    p_action_id,p_organization_id,p_project_id,assignment_version,saved_plan_id,'person',
    ARRAY[p_person_id],NULL,p_reason,p_request_id) s;
  RETURN saved_assignment_id;
END $$;
REVOKE ALL ON FUNCTION public.schedule_work_order_visit(uuid,uuid,uuid,uuid,date,date,jsonb,uuid,uuid,text,uuid[],uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.schedule_work_order_visit(uuid,uuid,uuid,uuid,date,date,jsonb,uuid,uuid,text,uuid[],uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_manager_work_orders(
  p_organization_id uuid,
  p_project_id uuid,
  p_status text,
  p_assignment text,
  p_assignee_id uuid,
  p_search text,
  p_due_from date,
  p_due_through date,
  p_after_action_id uuid,
  p_page_size integer,
  p_selection_token text
) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE receipt jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.projects p WHERE p.organization_id=p_organization_id
      AND private.can_manage_project(p.id)
  ) OR (p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id=p_project_id
      AND p.organization_id=p_organization_id AND private.can_manage_project(p.id)
  )) THEN
    RAISE EXCEPTION 'Manager work orders are unavailable' USING ERRCODE='42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN (
    'all','untracked','waiting','draft','planned','assigned','started','performed',
    'submitted','approved','returned','reopened','cancelled'
  ) OR p_assignment IS NULL OR p_assignment NOT IN ('all','unassigned','person','group','pool')
    OR p_search IS NULL OR length(btrim(p_search))>200
    OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 50
    OR (p_due_from IS NOT NULL AND p_due_through IS NOT NULL AND p_due_from>p_due_through)
    OR (p_selection_token IS NOT NULL AND p_selection_token !~ '^[0-9a-f]{64}$')
    OR (p_after_action_id IS NOT NULL AND p_selection_token IS NULL)
  THEN
    RAISE EXCEPTION 'Invalid manager work-order page' USING ERRCODE='22023';
  END IF;

  WITH managed_projects AS MATERIALIZED (
    SELECT p.id,p.name FROM public.projects p
    WHERE p.organization_id=p_organization_id AND private.can_manage_project(p.id)
  ), tasks AS MATERIALIZED (
    SELECT a.id AS action_id,p_organization_id AS organization_id,
      p.id AS project_id,p.name AS project_name,
      coalesce(plan.plan->>'title',a.title) AS title,
      a.status::text AS legacy_status,lifecycle.status AS task_status,
      coalesce(lifecycle.blocked,false) AS blocked,
      CASE WHEN w.action_id IS NOT NULL
        AND coalesce(lifecycle.status,'draft') IN ('draft','planned','assigned')
        THEN NOT (private.read_work_order_prerequisite(a.id)->>'ready')::boolean
        ELSE false END AS waiting_for_prerequisites,
      w.action_id IS NOT NULL AS initialized,
      plan.id AS plan_version_id,plan.planned_start,plan.planned_end,plan.plan->'visitTime' AS visit_time,
      a.due_date::date AS due_date,
      CASE WHEN plan.id IS NULL THEN a.site_id ELSE plan.site_id END AS site_id,site.name AS site_name,
      plan.plan->>'locationNote' AS location_note,
      plan.responsible_id AS plan_responsible_id,
      CASE WHEN plan.responsible_id IS NULL THEN NULL ELSE coalesce(
        nullif(to_jsonb(responsible)->>'display_name',''),
        nullif(to_jsonb(responsible)->>'full_name',''),plan.responsible_id::text
      ) END AS plan_responsible_name,
      assignment.id AS assignment_id,coalesce(assignment.mode,'unassigned') AS assignment_mode,
      coalesce(assignment.candidate_user_ids,ARRAY[]::uuid[]) AS candidate_user_ids,
      ARRAY(
        SELECT coalesce(nullif(to_jsonb(profile)->>'display_name',''),
          nullif(to_jsonb(profile)->>'full_name',''),member.id::text)
        FROM unnest(assignment.candidate_user_ids) WITH ORDINALITY member(id,position)
        LEFT JOIN public.profiles profile ON profile.id=member.id
        ORDER BY member.position
      ) AS candidate_names,
      assignment.claimed_by,
      CASE WHEN assignment.claimed_by IS NULL THEN NULL ELSE coalesce(
        nullif(to_jsonb(claimant)->>'display_name',''),
        nullif(to_jsonb(claimant)->>'full_name',''),assignment.claimed_by::text
      ) END AS claimed_by_name,
      coalesce(assignment.plan_version_id=plan.id,false) AS assignment_is_current,
      mapped.locations AS map_locations,
      CASE WHEN jsonb_array_length(mapped.locations)>0 THEN NULL
        WHEN mapped.source_count=0 THEN 'no_location'
        ELSE 'coordinates_missing_or_invalid' END AS map_unavailable_reason,
      mapped.source_count-jsonb_array_length(mapped.locations) AS map_unavailable_locations
    FROM public.actions a
    JOIN managed_projects p ON p.id=a.project_id
    LEFT JOIN public.work_orders w ON w.action_id=a.id
      AND w.project_id=p.id AND w.organization_id=p_organization_id
    LEFT JOIN LATERAL (
      SELECT v.id,v.plan,v.planned_start,v.planned_end,v.site_id,v.responsible_id,v.centerline_version_id
      FROM public.work_order_plan_versions v WHERE v.action_id=a.id
        AND v.project_id=p.id AND v.organization_id=p_organization_id
      ORDER BY v.version DESC LIMIT 1
    ) plan ON true
    LEFT JOIN LATERAL (
      SELECT v.id,v.mode,v.candidate_user_ids,v.claimed_by,v.plan_version_id
      FROM public.work_order_assignment_versions v WHERE v.action_id=a.id
        AND v.project_id=p.id AND v.organization_id=p_organization_id
      ORDER BY v.version DESC LIMIT 1
    ) assignment ON true
    LEFT JOIN LATERAL (
      SELECT v.status,v.blocked FROM public.work_order_lifecycle_versions v
      WHERE v.action_id=a.id AND v.project_id=p.id AND v.organization_id=p_organization_id
      ORDER BY v.version DESC LIMIT 1
    ) lifecycle ON true
    LEFT JOIN public.sites site ON site.id=CASE WHEN plan.id IS NULL THEN a.site_id ELSE plan.site_id END AND site.project_id=p.id
    LEFT JOIN LATERAL (
      WITH site_refs AS (
        SELECT CASE WHEN plan.id IS NULL THEN a.site_id ELSE plan.site_id END AS site_id,
          CASE WHEN plan.id IS NULL THEN 'action_site' ELSE 'plan_site' END AS source,0::bigint AS position
        WHERE CASE WHEN plan.id IS NULL THEN a.site_id ELSE plan.site_id END IS NOT NULL
        UNION ALL
        SELECT (stop.value->>'siteId')::uuid,'plan_visit_stop',stop.position
        FROM jsonb_array_elements(coalesce(plan.plan->'visitStops','[]'::jsonb)) WITH ORDINALITY stop(value,position)
      ), site_geometry AS (
        SELECT ref.*,s.name,coalesce(s.status='archived' OR s.archived_at IS NOT NULL,false) AS archived,
          private.manager_work_order_geometry(s.geometry_geojson,'Point') AS point,
          private.manager_work_order_geometry(jsonb_build_object('type','Point',
            'coordinates',jsonb_build_array(s.centroid_lng,s.centroid_lat)),'Point') AS centroid
        FROM site_refs ref LEFT JOIN public.sites s ON s.id=ref.site_id AND s.project_id=p.id
      ), locations AS (
        SELECT jsonb_build_object('id',g.source||':'||g.position||':'||g.site_id,'source',g.source,
          'source_id',g.site_id,'source_version_id',NULL,'name',coalesce(g.name,'Lokalitet'),'archived',g.archived,
          'coordinate_source',CASE WHEN g.centroid IS NOT NULL THEN 'site_stored_centroid' ELSE 'site_point' END,
          'sequence',g.position,'geometry',coalesce(g.centroid,g.point)) AS value,g.position
        FROM site_geometry g WHERE coalesce(g.centroid,g.point) IS NOT NULL
        UNION ALL
        SELECT jsonb_build_object('id','plan_watercourse:'||wc.id,'source','plan_watercourse',
          'source_id',wc.id,'source_version_id',wc.id,'name',wc.source,'archived',false,
          'coordinate_source','pinned_centerline','sequence',NULL,
          'geometry',private.manager_work_order_geometry(wc.geometry,'LineString')),21::bigint
        FROM public.watercourse_versions wc WHERE wc.id=plan.centerline_version_id
          AND wc.project_id=p.id AND wc.organization_id=p_organization_id AND wc.crs='EPSG:4326'
          AND private.manager_work_order_geometry(wc.geometry,'LineString') IS NOT NULL
      )
      SELECT coalesce((SELECT jsonb_agg(l.value ORDER BY l.position) FROM locations l),'[]'::jsonb) AS locations,
        (SELECT count(*) FROM site_refs)+(CASE WHEN plan.centerline_version_id IS NULL THEN 0 ELSE 1 END) AS source_count
    ) mapped ON true
    LEFT JOIN public.profiles responsible ON responsible.id=plan.responsible_id
    LEFT JOIN public.profiles claimant ON claimant.id=assignment.claimed_by
    -- Workflow-followup rows are metadata suggestions, not ordinary jobs. This
    -- matches the existing field job list and does not initialize them as jobs.
    WHERE a.action_type IS DISTINCT FROM 'workflow_followup'
  ), filtered AS MATERIALIZED (
    SELECT t.* FROM tasks t
    WHERE (p_project_id IS NULL OR t.project_id=p_project_id)
      AND (p_status='all' OR (p_status='untracked' AND t.task_status IS NULL)
        OR (p_status='waiting' AND (t.blocked OR t.waiting_for_prerequisites))
        OR t.task_status=p_status)
      AND (p_assignment='all' OR t.assignment_mode=p_assignment)
      AND (p_assignee_id IS NULL OR CASE
        WHEN t.assignment_mode='pool' AND t.claimed_by IS NOT NULL THEN t.claimed_by=p_assignee_id
        ELSE p_assignee_id=ANY(t.candidate_user_ids) END)
      AND (btrim(p_search)='' OR position(lower(btrim(p_search)) IN
        lower(concat_ws(' ',t.title,t.project_name,t.site_name,t.location_note)))>0)
      AND (p_due_from IS NULL OR t.due_date>=p_due_from)
      AND (p_due_through IS NULL OR t.due_date<=p_due_through)
  ), matching AS (
    SELECT t.* FROM filtered t WHERE p_after_action_id IS NULL OR t.action_id>p_after_action_id
    ORDER BY t.action_id LIMIT p_page_size+1
  ), lane_counts AS (
    SELECT CASE WHEN t.task_status='cancelled' THEN 'cancelled'
      WHEN t.blocked OR t.waiting_for_prerequisites THEN 'waiting'
      WHEN t.task_status IS NULL THEN 'untracked'
      WHEN t.task_status IN ('returned','reopened') THEN 'correction'
      WHEN t.task_status IN ('started','performed','submitted','approved') THEN t.task_status
      ELSE 'open' END AS lane,count(*) AS jobs FROM filtered t GROUP BY 1
  ), people AS (
    -- Catalog is independent of current search, filters and cursor; only people
    -- referenced by the latest assignments in authorized projects are listed.
    SELECT DISTINCT member.id FROM tasks t
    CROSS JOIN LATERAL unnest(t.candidate_user_ids) member(id)
  )
  SELECT jsonb_build_object(
    'organization_id',p_organization_id,'user_id',auth.uid(),
    'items',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.action_id) FROM matching t),'[]'::jsonb),
    'projects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) ORDER BY p.name,p.id)
      FROM managed_projects p),'[]'::jsonb),
    'assignees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',person.id,'name',coalesce(
      nullif(to_jsonb(profile)->>'display_name',''),nullif(to_jsonb(profile)->>'full_name',''),person.id::text
    )) ORDER BY person.id) FROM people person LEFT JOIN public.profiles profile ON profile.id=person.id),'[]'::jsonb),
    'totals',(SELECT jsonb_build_object('matchingJobs',count(*),
      'mappedJobs',count(*) FILTER(WHERE jsonb_array_length(t.map_locations)>0),
      'unmappedJobs',count(*) FILTER(WHERE jsonb_array_length(t.map_locations)=0),
      'positions',coalesce(sum(jsonb_array_length(t.map_locations)),0)) FROM filtered t),
    'statusTotals',coalesce((SELECT jsonb_agg(jsonb_build_object('status',s.status,'count',s.jobs) ORDER BY s.status)
      FROM (SELECT coalesce(t.task_status,'untracked') AS status,count(*) AS jobs FROM filtered t GROUP BY 1)s),'[]'::jsonb),
    'waitingJobs',(SELECT count(*) FROM filtered t WHERE t.blocked OR t.waiting_for_prerequisites),
    'laneTotals',(SELECT jsonb_object_agg(lane.id,coalesce(c.jobs,0))
      FROM unnest(ARRAY['open','started','performed','submitted','approved','waiting','correction','cancelled','untracked'])lane(id)
      LEFT JOIN lane_counts c ON c.lane=lane.id),
    'selectionToken',encode(sha256(convert_to(jsonb_build_object(
      'organization',p_organization_id,'actor',auth.uid(),
      'filters',jsonb_build_array(p_project_id,p_status,p_assignment,p_assignee_id,p_search,p_due_from,p_due_through),
      'projects',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM managed_projects p),'[]'::jsonb),
      'rows',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.action_id) FROM filtered t),'[]'::jsonb)
    )::text,'UTF8')),'hex')
  ) INTO receipt;
  IF p_selection_token IS NOT NULL AND p_selection_token IS DISTINCT FROM receipt->>'selectionToken' THEN
    RAISE EXCEPTION 'Manager selection changed; restart from first page' USING ERRCODE='PT409';
  END IF;
  RETURN NEXT receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.list_manager_work_orders(uuid,uuid,text,text,uuid,text,date,date,uuid,integer,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_manager_work_orders(uuid,uuid,text,text,uuid,text,date,date,uuid,integer,text)
  TO authenticated;
COMMENT ON FUNCTION public.list_manager_work_orders(uuid,uuid,text,text,uuid,text,date,date,uuid,integer,text) IS
  'Read-only manager selection, full filtered counts and stored scoped geometry. Token detects changed selection between pages; it is not a persisted report snapshot or a measured 100k viewport implementation.';

