CREATE TABLE private.work_order_photo_checkpoints (
  action_id uuid PRIMARY KEY REFERENCES public.work_orders(action_id) ON DELETE CASCADE,
  checkpoint text NOT NULL CHECK (length(btrim(checkpoint)) BETWEEN 1 AND 160),
  phase text NOT NULL CHECK (phase IN ('before','during','after'))
);
ALTER TABLE private.work_order_photo_checkpoints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.work_order_photo_checkpoints FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.set_work_order_photo_checkpoint(p_action_id uuid,p_checkpoint text,p_phase text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE project uuid; prior private.work_order_photo_checkpoints;
BEGIN
 SELECT project_id INTO project FROM public.work_orders WHERE action_id=p_action_id;
 IF auth.uid() IS NULL OR project IS NULL OR NOT private.can_manage_project(project) THEN
   RAISE EXCEPTION 'Work order unavailable' USING ERRCODE='42501';
 END IF;
 IF length(btrim(p_checkpoint)) NOT BETWEEN 1 AND 160 OR p_checkpoint IS NULL OR p_phase IS NULL
    OR p_phase NOT IN ('before','during','after') THEN RAISE EXCEPTION 'Invalid checkpoint' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('work-order:'||p_action_id,0));
 SELECT * INTO prior FROM private.work_order_photo_checkpoints WHERE action_id=p_action_id;
 IF prior.checkpoint=btrim(p_checkpoint) AND prior.phase=p_phase THEN RETURN; END IF;
 INSERT INTO private.work_order_photo_checkpoints(action_id,checkpoint,phase) VALUES(p_action_id,btrim(p_checkpoint),p_phase)
 ON CONFLICT(action_id) DO UPDATE SET checkpoint=excluded.checkpoint,phase=excluded.phase;
 INSERT INTO public.audit_events(project_id,event_type,entity_type,entity_id,title,actor,source,after_data)
 VALUES(project,'work_order.photo_checkpoint_changed','work_order',p_action_id,'Fotokontrolpunkt ændret',
        auth.uid()::text,'database_trigger',jsonb_build_object('checkpoint',btrim(p_checkpoint),'phase',p_phase,
        'previousCheckpoint',prior.checkpoint,'previousPhase',prior.phase));
END $$;

CREATE FUNCTION private.list_work_order_photo_series(p_action_id uuid,p_same_checkpoint boolean)
RETURNS TABLE(action_id uuid,project_id uuid,title text,checkpoint text,phase text,submission_id uuid,submission_version int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE anchor jsonb; target text;
BEGIN
 anchor:=private.get_work_order_photo_room(p_action_id);
 SELECT c.checkpoint INTO target FROM private.work_order_photo_checkpoints c WHERE c.action_id=p_action_id;
 RETURN QUERY
 SELECT w.action_id,w.project_id,coalesce(v.plan->>'title',a.title),c.checkpoint,c.phase,s.id,s.version
 FROM public.work_orders w JOIN public.actions a ON a.id=w.action_id
 LEFT JOIN private.work_order_photo_checkpoints c ON c.action_id=w.action_id
 LEFT JOIN LATERAL (SELECT h.plan FROM public.work_order_plan_versions h WHERE h.action_id=w.action_id ORDER BY h.version DESC LIMIT 1)v ON true
 LEFT JOIN LATERAL (SELECT h.id,h.version FROM public.work_order_submission_versions h
    WHERE h.action_id=w.action_id AND private.can_manage_project(w.project_id) ORDER BY h.version DESC LIMIT 1)s ON true
 WHERE w.project_id=(anchor->>'projectId')::uuid AND (private.can_read_work_order(w.action_id) OR private.has_work_order_photo_grant(w.action_id,auth.uid()))
 AND (p_same_checkpoint IS FALSE OR (target IS NOT NULL AND c.checkpoint=target) OR (target IS NULL AND w.action_id=p_action_id))
 ORDER BY w.action_id;
END $$;

CREATE FUNCTION public.set_work_order_photo_checkpoint(p_action_id uuid,p_checkpoint text,p_phase text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.set_work_order_photo_checkpoint(p_action_id,p_checkpoint,p_phase) $$;
CREATE FUNCTION public.list_work_order_photo_series(p_action_id uuid,p_same_checkpoint boolean)
RETURNS TABLE(action_id uuid,project_id uuid,title text,checkpoint text,phase text,submission_id uuid,submission_version int)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM private.list_work_order_photo_series(p_action_id,p_same_checkpoint) $$;
REVOKE ALL ON FUNCTION private.set_work_order_photo_checkpoint(uuid,text,text),public.set_work_order_photo_checkpoint(uuid,text,text),
 private.list_work_order_photo_series(uuid,boolean),public.list_work_order_photo_series(uuid,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.set_work_order_photo_checkpoint(uuid,text,text),public.set_work_order_photo_checkpoint(uuid,text,text),
 private.list_work_order_photo_series(uuid,boolean),public.list_work_order_photo_series(uuid,boolean) TO authenticated;
