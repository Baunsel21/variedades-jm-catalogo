-- Sandbox-only metadata seed for the Sirevya homepage editor.
-- This adds the four existing commercial category names to the Sandbox category picker.
-- It intentionally does NOT copy products, images, stock, prices, customers, orders or sales.
-- Safe to re-run; never move this file into supabase/migrations or Production.

begin;

with wanted(name, position) as (
  values
    ('CORSET', 1),
    ('CAMISONES', 2),
    ('CADENA DE CUERPO', 3),
    ('CINTURILLA', 4)
),
base as (
  select coalesce(max(sort_order), 0) as max_sort_order
  from public.categories
)
insert into public.categories (name, sort_order)
select wanted.name, base.max_sort_order + wanted.position * 100
from wanted
cross join base
where not exists (
  select 1
  from public.categories existing
  where lower(btrim(existing.name)) = lower(wanted.name)
);

do $verify$
begin
  if not exists (select 1 from public.categories where name = 'CORSET')
    or not exists (select 1 from public.categories where name = 'CAMISONES')
    or not exists (select 1 from public.categories where name = 'CADENA DE CUERPO')
    or not exists (select 1 from public.categories where name = 'CINTURILLA') then
    raise exception 'Sandbox homepage category metadata seed did not complete';
  end if;
end;
$verify$;

commit;
