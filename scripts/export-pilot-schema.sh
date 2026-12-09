set -euo pipefail
# Only the disposable project container. Export application definitions without
# table data, Auth credentials, Storage objects or managed platform internals.
db="supabase_db_$(sed -n 's/^project_id = "\([^"]*\)"/\1/p' supabase/config.toml)"
test -n "$db"
out=tmp/pilot-schema
mkdir -p "$out"
docker exec "$db" pg_dump -U supabase_admin -d postgres --schema-only --no-owner \
  --schema=public --schema=private --no-comments |
  sed -E '/^\\(un)?restrict /d; /^CREATE SCHEMA public;$/d' > "$out/01-schema.sql"
test -s "$out/01-schema.sql"

# Application triggers and policies on Supabase-owned tables are outside the
# schema selection above. Keep the platform's own Auth and Storage triggers.
docker exec -i "$db" psql -U supabase_admin -d postgres -XAt -v ON_ERROR_STOP=1 > "$out/02-platform-links.sql" <<'SQL'
select pg_get_triggerdef(t.oid) || ';'
from pg_trigger t join pg_proc f on f.oid=t.tgfoid
where t.tgrelid in ('auth.users'::regclass,'storage.objects'::regclass)
  and not t.tgisinternal and f.pronamespace in ('public'::regnamespace,'private'::regnamespace)
order by t.tgname;
select format('create policy %I on storage.objects as %s for %s to %s%s%s;',
  policyname, permissive, cmd,
  (select string_agg(quote_ident(r),', ') from unnest(roles) r),
  case when qual is null then '' else ' using (' || qual || ')' end,
  case when with_check is null then '' else ' with check (' || with_check || ')' end)
from pg_policies where schemaname='storage' and tablename='objects' order by policyname;
select format('insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values (%L,%L,false,%L,%L) on conflict(id) do nothing;',
  id,name,file_size_limit,allowed_mime_types)
from storage.buckets where not public order by id;
SQL
test -s "$out/02-platform-links.sql"
