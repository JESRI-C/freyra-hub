-- Extend only the bounded list branch. Keep the existing permission checks, pagination,
-- archive filter and unrelated customer operations. Fail if the underlying query changes.
do $migration$
declare
  definition text := pg_get_functiondef('private.query_work_customers(uuid,uuid,text,jsonb)'::regprocedure);
  original text := $old$select jsonb_build_object('id',c.id,'number',c.number,'version',c.version,'data',v.data) item,c.number,c.id
      from private.work_customers c join private.work_customer_versions v on v.customer_id=c.id and v.version=c.version
      where c.organization_id=org and private.can_plan_work_customer(org,c.id)
        and ((payload->>'includeArchived')::boolean or not (v.data->>'archived')::boolean)
        and (query_text='' or position(lower(query_text) in lower((v.data->>'name')||' '||c.number))>0)$old$;
  replacement text := $new$select jsonb_build_object('id',c.id,'number',c.number,'version',c.version,'data',v.data)
        || case when hit.item is null then '{}'::jsonb else jsonb_build_object('matchedCase',hit.item) end item,c.number,c.id
      from private.work_customers c join private.work_customer_versions v on v.customer_id=c.id and v.version=c.version
      left join lateral (
        select jsonb_build_object('projectId',b.project_id,'number',b.number,'customerReference',r.customer_reference) item
        from private.work_customer_cases b
        join private.work_case_customer_versions r on r.project_id=b.project_id and r.version=b.version
          and r.organization_id=b.organization_id
        where query_text<>'' and b.organization_id=org and r.customer_id=c.id
          and private.can_read_project(b.project_id)
          and position(lower(query_text) in lower(r.customer_reference))>0
        order by (lower(r.customer_reference)=lower(query_text)) desc,b.number,b.project_id limit 1
      ) hit on true
      where c.organization_id=org and private.can_plan_work_customer(org,c.id)
        and ((payload->>'includeArchived')::boolean or not (v.data->>'archived')::boolean)
        and (query_text='' or hit.item is not null or position(lower(query_text) in
          lower(concat_ws(' ',v.data->>'name',c.number,v.data->>'registrationNumber')))>0)$new$;
begin
  definition := replace(definition, E'\r\n', E'\n');
  original := replace(original, E'\r\n', E'\n');
  if position(original in definition)=0 then raise exception 'Unexpected customer list definition'; end if;
  execute replace(definition,original,replacement);
end $migration$;
