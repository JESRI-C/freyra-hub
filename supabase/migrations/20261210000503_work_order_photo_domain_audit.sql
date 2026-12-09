-- Write photo audit events from the exact domain row changed by the caller.
CREATE FUNCTION private.audit_work_order_photo_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  action uuid := coalesce(NEW.action_id, OLD.action_id);
  project uuid;
  event text;
  heading text;
  detail jsonb;
BEGIN
  SELECT project_id INTO project FROM public.work_orders WHERE action_id=action;
  IF project IS NULL THEN RETURN NULL; END IF; -- parent job removed by a cascading delete
  IF TG_TABLE_NAME='work_order_photo_contributors' THEN
    event := 'work_order.photo_access_changed';
    heading := 'Adgang til fotodokumentation ændret';
    detail := jsonb_build_object('userId',coalesce(NEW.user_id,OLD.user_id),
      'role',NEW.contributor_role,'previousRole',OLD.contributor_role);
  ELSE
    event := 'work_order.photo_checkpoint_changed';
    heading := 'Fotokontrolpunkt ændret';
    detail := jsonb_build_object('checkpoint',NEW.checkpoint,'phase',NEW.phase,
      'previousCheckpoint',OLD.checkpoint,'previousPhase',OLD.phase);
  END IF;
  INSERT INTO public.audit_events(project_id,event_type,entity_type,entity_id,title,actor,source,after_data)
  VALUES(project,event,'work_order',action,heading,auth.uid()::text,'database_trigger',detail);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.audit_work_order_photo_change() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER work_order_photo_access_audit AFTER INSERT OR UPDATE OR DELETE
ON private.work_order_photo_contributors FOR EACH ROW EXECUTE FUNCTION private.audit_work_order_photo_change();
CREATE TRIGGER work_order_photo_checkpoint_audit AFTER INSERT OR UPDATE OR DELETE
ON private.work_order_photo_checkpoints FOR EACH ROW EXECUTE FUNCTION private.audit_work_order_photo_change();

CREATE OR REPLACE FUNCTION private.set_work_order_photo_contributor(p_action_id uuid,p_email text,p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE project uuid; recipient uuid;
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
  IF p_role IS NULL THEN
    DELETE FROM private.work_order_photo_contributors WHERE action_id=p_action_id AND user_id=recipient;
  ELSE
    INSERT INTO private.work_order_photo_contributors AS c(action_id,user_id,contributor_role,granted_by)
    VALUES(p_action_id,recipient,p_role,auth.uid())
    ON CONFLICT(action_id,user_id) DO UPDATE SET contributor_role=excluded.contributor_role,
      granted_by=excluded.granted_by,granted_at=clock_timestamp()
      WHERE c.contributor_role IS DISTINCT FROM excluded.contributor_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.set_work_order_photo_checkpoint(p_action_id uuid,p_checkpoint text,p_phase text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE project uuid;
BEGIN
  SELECT project_id INTO project FROM public.work_orders WHERE action_id=p_action_id;
  IF auth.uid() IS NULL OR project IS NULL OR NOT private.can_manage_project(project) THEN
    RAISE EXCEPTION 'Work order unavailable' USING ERRCODE='42501';
  END IF;
  IF length(btrim(p_checkpoint)) NOT BETWEEN 1 AND 160 OR p_checkpoint IS NULL OR p_phase IS NULL
    OR p_phase NOT IN ('before','during','after') THEN RAISE EXCEPTION 'Invalid checkpoint' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('work-order:'||p_action_id,0));
  INSERT INTO private.work_order_photo_checkpoints AS c(action_id,checkpoint,phase) VALUES(p_action_id,btrim(p_checkpoint),p_phase)
  ON CONFLICT(action_id) DO UPDATE SET checkpoint=excluded.checkpoint, phase=excluded.phase
    WHERE (c.checkpoint,c.phase) IS DISTINCT FROM (excluded.checkpoint,excluded.phase);
END $$;
