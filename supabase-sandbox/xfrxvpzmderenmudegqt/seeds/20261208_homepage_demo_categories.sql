-- Sandbox-only metadata seed for the Sirevya homepage editor.
-- Adds only the four existing commercial category names to the Sandbox category picker.
-- No products, images, stock, prices, customers, orders or sales are copied.
-- Idempotent: re-running does not rename or reorder categories edited by an administrator.
-- Never move this file into supabase/migrations or Production.

begin;

with wanted(name, sort_order) as (
  values
    ('CORSET', 100),
    ('CINTURILLA', 200),
    ('CADENA DE CUERPO', 300),
    ('CAMISONES', 400)
)
insert into public.categories (name, sort_order)
select wanted.name, wanted.sort_order
from wanted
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
