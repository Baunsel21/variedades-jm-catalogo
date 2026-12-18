DO $assert$
BEGIN
  IF NOT has_table_privilege('anon','public.products','SELECT')
     OR has_table_privilege('anon','public.products','INSERT')
     OR has_table_privilege('anon','public.products','UPDATE')
     OR has_table_privilege('anon','public.products','DELETE') THEN
    RAISE EXCEPTION 'Anonymous products privileges are not SELECT-only.';
  END IF;

  IF NOT has_table_privilege('authenticated','public.products','SELECT')
     OR NOT has_table_privilege('authenticated','public.products','INSERT')
     OR NOT has_table_privilege('authenticated','public.products','UPDATE')
     OR NOT has_table_privilege('authenticated','public.products','DELETE') THEN
    RAISE EXCEPTION 'Authenticated product admin CRUD privileges were not preserved.';
  END IF;

  IF has_table_privilege('anon','public.inventory_reservations','SELECT')
     OR has_table_privilege('anon','public.inventory_reservations','INSERT')
     OR has_table_privilege('anon','public.inventory_reservations','UPDATE')
     OR has_table_privilege('anon','public.inventory_reservations','DELETE')
     OR has_table_privilege('authenticated','public.inventory_reservations','SELECT')
     OR has_table_privilege('authenticated','public.inventory_reservations','INSERT')
     OR has_table_privilege('authenticated','public.inventory_reservations','UPDATE')
     OR has_table_privilege('authenticated','public.inventory_reservations','DELETE') THEN
    RAISE EXCEPTION 'Browser roles retain direct inventory_reservations privileges.';
  END IF;

  IF has_table_privilege('anon','public.web_orders','SELECT')
     OR has_table_privilege('anon','public.web_orders','INSERT')
     OR has_table_privilege('anon','public.web_orders','UPDATE')
     OR has_table_privilege('anon','public.web_orders','DELETE') THEN
    RAISE EXCEPTION 'Anonymous web_orders privileges remain.';
  END IF;

  IF NOT has_table_privilege('authenticated','public.web_orders','SELECT')
     OR has_table_privilege('authenticated','public.web_orders','INSERT')
     OR has_table_privilege('authenticated','public.web_orders','UPDATE')
     OR has_table_privilege('authenticated','public.web_orders','DELETE') THEN
    RAISE EXCEPTION 'Authenticated web_orders access is not SELECT-only.';
  END IF;

  IF NOT has_table_privilege('service_role','public.products','INSERT')
     OR NOT has_table_privilege('service_role','public.inventory_reservations','UPDATE')
     OR NOT has_table_privilege('service_role','public.web_orders','DELETE') THEN
    RAISE EXCEPTION 'Trusted service_role CRUD privileges were not preserved.';
  END IF;

  IF (SELECT count(*) FROM public.products) <> 1
     OR (SELECT count(*) FROM public.inventory_reservations) <> 1
     OR (SELECT count(*) FROM public.web_orders) <> 1 THEN
    RAISE EXCEPTION 'ACL migration unexpectedly changed business rows.';
  END IF;

  IF (SELECT count(*) FROM pg_class
      WHERE oid IN ('public.products'::regclass,
                    'public.inventory_reservations'::regclass,
                    'public.web_orders'::regclass)
        AND relrowsecurity) <> 3 THEN
    RAISE EXCEPTION 'RLS was changed by the ACL migration.';
  END IF;
END
$assert$;

SELECT 'PASS: Sandbox table ACL regression; browser grants restricted, admin/server access preserved, RLS and rows unchanged.' AS result;
