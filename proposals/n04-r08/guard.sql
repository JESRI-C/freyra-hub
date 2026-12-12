-- Local proposal only. No publication. No replacement of existing triggers or policies.
-- Run only through the temporary PGlite harness in this directory.
-- All reads retain the invoking role's RLS. No existing row is backfilled.
alter table public.watercourse_observation_reviews add column n04_evidence_hash text;

-- A partial structured envelope remains model data even without a schema or photo.
-- Free prose mentioning a species, estimate, model or partner is not a protocol.
create function private.n04_model(x jsonb) returns boolean
language plpgsql immutable strict security invoker set search_path='' as $$
declare s text; part jsonb;
begin
  case jsonb_typeof(x)
    when 'string' then
      s:=x#>>'{}';
      if s ~* 'freyra[.]photo[.]v[0-9]' then return true; end if;
      if strpos(s,'"')=0 then return false; end if;
      -- Decode JSON escapes in whole embedded objects, including escaped keys.
      if btrim(s) ~ '^[{[]' then
        begin
          part:=s::jsonb;
          if private.n04_model(part) then return true; end if;
        exception when invalid_text_representation or untranslatable_character then null;
        end;
      end if;
      s:=replace(s,chr(92)||'"','"');
      return s ~ '"(suggestion|model_version|photo_sha256)"[[:space:]]*:'
        or (s ~ '"status"[[:space:]]*:[[:space:]]*"experimental"' and s ~ '"score"[[:space:]]*:')
        or s ~ '"[^"]*\\u[0-9a-fA-F]{4}[^"]*"[[:space:]]*:';
    when 'object' then
      if x ?| array['suggestion','model_version','photo_sha256']
        or (x ? 'score' and x->>'status'='experimental')
        or x->>'schema' like 'freyra.photo.%' then return true; end if;
      for part in select value from jsonb_each(x) loop
        if private.n04_model(part) then return true; end if;
      end loop;
    when 'array' then
      for part in select value from jsonb_array_elements(x) loop
        if private.n04_model(part) then return true; end if;
      end loop;
    else null;
  end case;
  return false;
end $$;

-- Snapshot the actual reviewed source set (including version and photo decision).
create function private.n04_photos(p uuid, ids uuid[]) returns jsonb
language sql stable security invoker set search_path='' set timezone='UTC' as $$
  select case when count(*)=cardinality(ids) and count(distinct m.id)=count(*) and count(*)>0
    then jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id','media:'||m.id,'checksum',m.sha256,'photoPointReview',m.photo_point_review,
      'version',coalesce(m.version,to_jsonb(m.uploaded_at)#>>'{}'))) order by u.ord) end
  from unnest(ids) with ordinality u(id,ord)
  join public.reviewed_report_media_sources m on m.id=u.id and m.project_id=p
  where m.sha256 ~ '^[0-9a-f]{64}$' and coalesce(m.version,to_jsonb(m.uploaded_at)#>>'{}') is not null
    and (m.storage_bucket is distinct from 'monitoring-uploads' or m.photo_point_review is not null)
$$;

create function private.n04_fingerprint(o public.watercourse_observations, photos jsonb)
returns text language sql stable strict security invoker set search_path='' set timezone='UTC' as $$
  select encode(sha256(convert_to(jsonb_build_array(to_jsonb(o), photos)::text,'UTF8')),'hex')
$$;

create function private.n04_review() returns trigger
language plpgsql security invoker set search_path='' as $$
declare o public.watercourse_observations;
begin
  new.n04_evidence_hash:=null;
  select * into o from public.watercourse_observations where id=new.observation_id;
  if not found or new.approved_by is distinct from auth.uid() then
    raise exception 'Observation missing' using errcode='42501';
  end if;
  -- Screening may be reviewed but can never qualify as a confirmed observation.
  if o.determination_level<>'observed' then return new; end if;
  if o.created_by=new.approved_by or new.approved_at<o.created_at
     or not private.can_write_project(o.project_id) or private.n04_model(to_jsonb(o)) then
    raise exception 'Independent review required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('report-photo-review:'||o.project_id,0));
  new.n04_evidence_hash:=private.n04_fingerprint(o,private.n04_photos(o.project_id,o.source_ids));
  if new.n04_evidence_hash is null then
    raise exception 'Incomplete originals' using errcode='42501';
  end if;
  return new;
end $$;
create trigger zz_n04_review before insert on public.watercourse_observation_reviews
for each row execute function private.n04_review();

-- Exact Danish rendering used by loadReviewedReportObservations at 29ad274.
create function private.n04_station(n numeric) returns text
language sql immutable strict security invoker set search_path='' as $$
  select translate(rtrim(to_char(round(n,3),'FM999,999,999,990.999'),'.'),',.', '.,')
$$;

create view private.n04_observations with (security_invoker=true) as
select o.project_id,o.organization_id,o.id,o.kind,o.text, v.approved_by,v.approved_at, f.photos,
  (seg->>'name')||' · station '||private.n04_station((seg->>'fromM')::numeric)||'–'||
    private.n04_station((seg->>'toM')::numeric)||' m · '||o.feature_key||'. '||o.text||chr(10)||
  case when nullif(o.comparison->>'afterId','') is not null then
    'Førfoto: media:'||(o.comparison->>'beforeId')||' ('||coalesce(o.comparison->>'beforeLight','lys ukendt')||
    '). Efterfoto: media:'||(o.comparison->>'afterId')||' ('||coalesce(o.comparison->>'afterLight','lys ukendt')||').'
  else 'Kildefoto: media:'||array_to_string(o.source_ids,', media:')||
    coalesce(' ('||nullif(o.comparison->>'beforeLight','')||')','')||'.' end||chr(10)||
  'Centerlinjeversion '||l.version||' ('||l.id||'), delstrækning '||o.segment_id||
    '. Linjekilde: '||l.source||'. Opmålingsmetode: '||l.method||'.'||chr(10)||
  case o.kind when 'water' then 'Synligt vand' when 'vegetation' then 'Vegetation'
    when 'tree' then 'Træ / trægruppe' when 'recommendation' then 'Stedbunden anbefaling' end||
    ' · Observeret. Observation '||o.id||'. Gennemgået '||
    replace(to_jsonb(v.approved_at at time zone 'UTC')#>>'{}',' ', 'T')||'+00:00 af '||v.approved_by||
    '. Forbehold: '||coalesce((select string_agg(case flag
      when 'missing_gps' then 'GPS mangler' when 'missing_heading' then 'Kameraretning mangler'
      when 'lighting_not_comparable' then 'Lysforhold er ukendte eller forskellige'
      when 'position_difference_over_20m' then 'Fotopositioner er over 20 m fra hinanden'
      when 'direction_difference_over_30deg' then 'Kameraretning afviger over 30 grader'
      when 'same_source' then 'Samme foto er valgt to gange'
      when 'comparison_not_selected' then 'Intet før/efter-par valgt'
      when 'missing_capture_time' then 'Optagetid mangler' else flag end,', ' order by ord)
      from unnest(o.quality_flags) with ordinality q(flag,ord)),'ingen registreret')||'.' as body
from public.watercourse_observations o
join public.watercourse_observation_reviews v on v.observation_id=o.id
join public.watercourse_versions l on l.id=o.centerline_version_id and l.project_id=o.project_id
  and l.organization_id=o.organization_id
cross join lateral jsonb_array_elements(l.segments) seg
cross join lateral (select private.n04_photos(o.project_id,o.source_ids) photos) f
where seg->>'id'=o.segment_id and o.determination_level='observed' and o.kind<>'species'
  and v.approved_by<>o.created_by and v.approved_at>=o.created_at
  and v.n04_evidence_hash=private.n04_fingerprint(o,f.photos)
  and private.can_read_project(o.project_id) and not private.n04_model(to_jsonb(o));

-- Parse in original UUID order. Never match fragments, quoted denials or altered stamps.
create function private.n04_match(p uuid, org uuid, c jsonb, at_time timestamptz)
returns uuid[] language plpgsql stable security invoker set search_path='' as $$
declare s jsonb; rest text; r record; photo jsonb; actual jsonb;
  used text[]:='{}'; result uuid[]:='{}';
begin
  select value into s from jsonb_array_elements(c->'sections') where value->>'id'='section-4';
  if s is null or s->'reviewed' is distinct from 'true'::jsonb or
      s->>'basis' not in ('observed','documented') then return null; end if;
  rest:=s->>'text';
  for r in select * from private.n04_observations
    where project_id=p and organization_id=org and approved_at<=at_time order by id loop
    if r.body is null or (rest<>r.body and not starts_with(rest,r.body||chr(10)||chr(10))) then continue; end if;
    for photo in select value from jsonb_array_elements(r.photos) loop
      select value into actual from jsonb_array_elements(c->'sources') where value->>'id'=photo->>'id';
      if actual is null or not (actual @> photo) or
        nullif(actual->'photoPointReview','null'::jsonb) is distinct from photo->'photoPointReview'
        or not (s->'sourceIds' ? (photo->>'id')) then return null; end if;
      if not ((photo->>'id')=any(used)) then used:=array_append(used,photo->>'id'); end if;
    end loop;
    result:=array_append(result,r.id);
    if rest=r.body then
      if cardinality(used)=jsonb_array_length(s->'sourceIds') then return result; end if;
      return null;
    end if;
    rest:=substr(rest,length(r.body)+3);
  end loop;
  return null;
end $$;

-- Run before normalisation as well as after all existing snapshot builders.
create function private.n04_report() returns trigger
language plpgsql security invoker set search_path='' as $$
declare d public.report_documents; s jsonb;
begin
  if private.n04_model(new.content) then
    raise exception 'Model data belongs outside reports' using errcode='42501';
  end if;
  if tg_when='BEFORE' or new.status<>'approved' then return new; end if;
  select value into s from jsonb_array_elements(new.content->'sections') where value->>'id'='section-4';
  if s is null or s->>'basis' not in ('observed','documented') or
    (coalesce(new.content->>'templateId','')<>'watercourse' and not exists(
      select from jsonb_array_elements_text(s->'sourceIds') src where src like 'media:%'))
    then return new; end if;
  select * into d from public.report_documents where id=new.report_id;
  perform pg_advisory_xact_lock_shared(hashtextextended('report-photo-review:'||d.project_id,0));
  if d.id is null or not private.can_manage_project(d.project_id) or
    new.created_by is distinct from auth.uid() or new.content ? 'requestedCorrection' or
    not exists(select from public.report_revisions prev where prev.report_id=new.report_id
      and prev.version=new.version-1 and prev.status='review' and prev.content=new.content
      and prev.created_by<>new.created_by and prev.created_at<=new.created_at)
    or private.n04_match(d.project_id,d.organization_id,new.content,new.created_at) is null then
    raise exception 'Current evidence and unchanged independent review required' using errcode='42501';
  end if;
  return new;
end $$;
create trigger aa_n04_raw before insert on public.report_revisions
for each row execute function private.n04_report();
create trigger n04_frozen after insert on public.report_revisions
for each row execute function private.n04_report();

-- Explicit copy from a reviewed report. Do not copy any text from an internal note.
create view private.r08_copy with (security_invoker=true) as
select d.organization_id,d.project_id,d.id report_id,r.id revision_id,r.version report_version,
  o.id observation_id,r.id::text||':'||o.id::text source,o.approved_by,o.approved_at,
  r.created_by report_approved_by,r.created_at report_approved_at,o.photos,
  r.content->>'title' title,a->>'text' summary,o.text results,b->>'text' limitations
from public.report_documents d
join public.report_revisions r on r.report_id=d.id and r.status='approved'
join public.report_revisions prev on prev.report_id=d.id and prev.version=r.version-1
  and prev.status='review' and prev.content=r.content and prev.created_by<>r.created_by
  and prev.created_at<=r.created_at
join private.n04_observations o on o.project_id=d.project_id and o.organization_id=d.organization_id
  and o.id=any(private.n04_match(d.project_id,d.organization_id,r.content,r.created_at))
cross join lateral jsonb_array_elements(r.content->'sections') a
cross join lateral jsonb_array_elements(r.content->'sections') b
where a->>'id'='section-1' and b->>'id'='section-10'
  and a->'reviewed'='true'::jsonb and b->'reviewed'='true'::jsonb
  and a->>'basis' in ('documented','observed') and b->>'basis'<>'screening'
  and not exists(select 1 from jsonb_array_elements(o.photos) photo
    where not (a->'sourceIds' ? (photo->>'id')))
  and o.kind in ('vegetation','tree','water') and r.content->>'templateId'='watercourse'
  and not r.content ?| array['requestedCorrection','workOrderApproval','workflowSnapshot']
  and not private.n04_model(r.content) and private.can_read_project(d.project_id)
  and not exists(select from public.report_revisions later where later.report_id=d.id and later.version>r.version);

-- Blank results remain internal even when summary or title contains a claim.
-- Reuse existing per-report and per-photo locks. Read checks are repeated by the view.
create function private.r08_check() returns trigger
language plpgsql security invoker set search_path='' as $$
declare rid uuid;
begin
  if new.kind<>'public_page' or coalesce(new.payload->>'results','')='' then return new; end if;
  select r.report_id into rid from public.report_revisions r join public.report_documents d on d.id=r.report_id
    where r.id::text=split_part(new.payload->>'source',':',1)
      and d.project_id=new.project_id and d.organization_id=new.organization_id;
  if rid is not null and auth.uid()=new.created_by and private.can_write_project(new.project_id) then
    perform pg_advisory_xact_lock(hashtextextended(rid::text,0));
    perform pg_advisory_xact_lock_shared(hashtextextended('report-photo-review:'||new.project_id,0));
    if exists(select from private.r08_copy c where c.report_id=rid and c.project_id=new.project_id
        and c.organization_id=new.organization_id and c.title=new.title and new.payload=jsonb_build_object(
        'source',c.source,'results',c.results,'summary',c.summary,'limitations',c.limitations))
      then return new; end if;
  end if;
  raise exception 'Use exact approved text or keep as internal notes' using errcode='42501';
end $$;
create trigger zz_r08_check before insert on public.project_workspace_entries
for each row execute function private.r08_check();

-- Only this projection is for approved copy. It is not a public endpoint.
create view public.r08_verified_copy with (security_invoker=true,security_barrier=true) as
select e.id workspace_version_id,e.entry_id,e.version workspace_version,c.*
from public.project_workspace_entries e join private.r08_copy c
  on c.project_id=e.project_id and c.organization_id=e.organization_id and c.title=e.title
  and e.payload=jsonb_build_object('source',c.source,'results',c.results,
     'summary',c.summary,'limitations',c.limitations)
where e.kind='public_page' and not exists(select from public.project_workspace_entries later
  where later.entry_id=e.entry_id and later.version>e.version);

revoke all on private.n04_observations, private.r08_copy, public.r08_verified_copy from public, anon, authenticated;
grant select on private.n04_observations, private.r08_copy, public.r08_verified_copy to authenticated;
revoke all on function private.n04_review(), private.n04_report(), private.r08_check()
  from public, anon, authenticated;
revoke all on function private.n04_model(jsonb), private.n04_station(numeric), private.n04_photos(uuid,uuid[]),
  private.n04_fingerprint(public.watercourse_observations,jsonb), private.n04_match(uuid,uuid,jsonb,timestamptz)
  from public, anon;
grant execute on function private.n04_model(jsonb), private.n04_station(numeric), private.n04_photos(uuid,uuid[]),
  private.n04_fingerprint(public.watercourse_observations,jsonb), private.n04_match(uuid,uuid,jsonb,timestamptz)
  to authenticated;
