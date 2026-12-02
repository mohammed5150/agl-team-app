-- Schema fingerprint: one row per table, column, policy, function, trigger,
-- view, constraint, index, grant and realtime publication entry in the
-- `public`, `app` and `backup` schemas.
--
-- Run it against two databases and compare the output to see where they
-- differ. It reads catalog tables only: no application data, no secrets.
-- See docs/DATABASE.md, "Checking for drift".
--
-- Function and view bodies are reduced to an md5 after whitespace is
-- collapsed and the `public.` / `app.` qualifiers are removed, so moving a
-- helper between those two schemas does not show as a change but an edit to
-- its body does. Comments inside a function body DO change the md5.

with s as (select unnest(array['public','app','backup']) as n)
select kind, name, detail from (
  select 'table' kind, n.nspname||'.'||c.relname name, 'rls='||c.relrowsecurity::text detail
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in (select n from s)
  union all
  select 'column', table_schema||'.'||table_name||'.'||column_name, data_type||' null='||is_nullable||' default='||coalesce(regexp_replace(column_default,'public\.|app\.','','g'),'-')
    from information_schema.columns where table_schema in (select n from s)
  union all
  select 'policy', schemaname||'.'||tablename||'.'||policyname, cmd||' roles='||array_to_string(roles,',')||' using='||coalesce(regexp_replace(qual,'public\.|app\.','','g'),'-')||' check='||coalesce(regexp_replace(with_check,'public\.|app\.','','g'),'-')
    from pg_policies where schemaname in (select n from s)
  union all
  select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', 'secdef='||p.prosecdef::text||' md5='||md5(regexp_replace(regexp_replace(pg_get_functiondef(p.oid),'public\.|app\.','','g'),'\s+',' ','g'))
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in (select n from s) and p.prokind='f'
  union all
  select 'trigger', n.nspname||'.'||c.relname||'.'||t.tgname, regexp_replace(regexp_replace(pg_get_triggerdef(t.oid),'public\.|app\.','','g'),'\s+',' ','g')
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in (select n from s)
  union all
  select 'view', n.nspname||'.'||c.relname, 'md5='||md5(regexp_replace(regexp_replace(pg_get_viewdef(c.oid),'public\.|app\.','','g'),'\s+',' ','g'))||' opts='||coalesce(array_to_string(c.reloptions,','),'-')
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='v' and n.nspname in (select n from s)
  union all
  select 'constraint', n.nspname||'.'||c.relname||'.'||k.conname, regexp_replace(pg_get_constraintdef(k.oid),'public\.|app\.','','g')
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in (select n from s)
  union all
  select 'index', schemaname||'.'||indexname, regexp_replace(indexdef,'public\.|app\.','','g') from pg_indexes where schemaname in (select n from s)
  union all
  select 'grant', table_schema||'.'||table_name||' -> '||grantee, string_agg(privilege_type, ',' order by privilege_type)
    from information_schema.role_table_grants where table_schema in (select n from s) and grantee in ('anon','authenticated','PUBLIC') group by table_schema, table_name, grantee
  union all
  select 'fn_grant', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', coalesce((select string_agg(r, ',' order by r) from (select case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end r from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type='EXECUTE') x where r in ('PUBLIC','anon','authenticated')),'-')
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in (select n from s) and p.prokind='f'
  union all
  select 'publication', pubname||':'||schemaname||'.'||tablename, '-' from pg_publication_tables where schemaname in (select n from s)
) q order by 1,2
;
