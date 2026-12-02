-- Add the gallery table only when it is absent.
-- Production currently has this table and its policies; in that environment this
-- migration exits without changing schema, privileges, or data.
-- The DDL is additive and contains no row migration or destructive operation.
BEGIN;

DO $migration$
BEGIN
  IF to_regclass('public.product_images') IS NULL THEN
    EXECUTE $ddl$
      CREATE TABLE public.product_images (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
        image_path text NOT NULL,
        sort_order integer NOT NULL DEFAULT 0,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    $ddl$;

    EXECUTE 'CREATE INDEX product_images_product_id_idx ON public.product_images USING btree (product_id)';
    EXECUTE 'CREATE INDEX product_images_user_id_idx ON public.product_images USING btree (user_id)';
    EXECUTE 'ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY';

    EXECUTE $policy$
      CREATE POLICY product_images_select_own ON public.product_images
      FOR SELECT TO authenticated
      USING (
        (SELECT public.is_store_admin())
        AND user_id = (SELECT auth.uid())
      )
    $policy$;

    EXECUTE $policy$
      CREATE POLICY product_images_insert_own ON public.product_images
      FOR INSERT TO authenticated
      WITH CHECK (
        (SELECT public.is_store_admin())
        AND user_id = (SELECT auth.uid())
        AND EXISTS (
          SELECT 1 FROM public.products AS p
          WHERE p.id = product_images.product_id
            AND p.user_id = (SELECT auth.uid())
          LIMIT 1
        )
      )
    $policy$;

    EXECUTE $policy$
      CREATE POLICY product_images_update_own ON public.product_images
      FOR UPDATE TO authenticated
      USING (
        (SELECT public.is_store_admin())
        AND user_id = (SELECT auth.uid())
      )
      WITH CHECK (
        (SELECT public.is_store_admin())
        AND user_id = (SELECT auth.uid())
        AND EXISTS (
          SELECT 1 FROM public.products AS p
          WHERE p.id = product_images.product_id
            AND p.user_id = (SELECT auth.uid())
          LIMIT 1
        )
      )
    $policy$;

    EXECUTE $policy$
      CREATE POLICY product_images_delete_own ON public.product_images
      FOR DELETE TO authenticated
      USING (
        (SELECT public.is_store_admin())
        AND user_id = (SELECT auth.uid())
      )
    $policy$;

    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.product_images FROM PUBLIC, anon';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_images TO authenticated, service_role';
  END IF;
END;
$migration$;

COMMIT;