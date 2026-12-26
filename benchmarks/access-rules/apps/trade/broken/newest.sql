-- Uses the newest version of a type instead of the one that stays with the application.
do $break$
declare
  f record;
  changed integer := 0;
begin
  for f in select pg_get_functiondef(p.oid) as before from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private', 'internal') and p.prokind = 'f' loop
    if regexp_replace(f.before, 'coalesce\(app\.version, \(select', 'coalesce(null, (select', 'gi') <> f.before then
      execute regexp_replace(f.before, 'coalesce\(app\.version, \(select', 'coalesce(null, (select', 'gi');
      changed := changed + 1;
    end if;
  end loop;
  if changed = 0 then raise exception 'nothing was broken'; end if;
end $break$;
