-- Takes no row locks, so that work at the same moment mixes.
do $break$
declare
  f record;
  changed integer := 0;
begin
  for f in select pg_get_functiondef(p.oid) as before from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private', 'internal') and p.prokind = 'f' loop
    if regexp_replace(f.before, 'for (no key )?update( of \w+)?', '', 'gi') <> f.before then
      execute regexp_replace(f.before, 'for (no key )?update( of \w+)?', '', 'gi');
      changed := changed + 1;
    end if;
  end loop;
  if changed = 0 then raise exception 'nothing was broken'; end if;
end $break$;
