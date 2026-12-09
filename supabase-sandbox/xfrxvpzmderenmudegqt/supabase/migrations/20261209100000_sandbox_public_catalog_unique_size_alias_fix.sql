-- Sandbox-only correction: the public catalog was checking the mojibake token
-- 'Ãºnica' instead of the real lowercase 'única' when matching empty-size aliases.
-- This made an active variant reservation with size='' or size='Única' fail to
-- reduce the displayed stock for variants using the other spelling.
-- Patch only the two occurrences in the currently deployed definition; preserve
-- its remaining SQL, SECURITY DEFINER settings, owner, and ACL.
BEGIN;

DO $migration$
DECLARE
  v_oid regprocedure := to_regprocedure('public.get_public_catalog()');
  v_definition text;
  v_bad text := 'Ãºnica';
  v_good text := 'única';
  v_count integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Expected public.get_public_catalog() to exist';
  END IF;

  v_definition := pg_get_functiondef(v_oid);
  v_count := (length(v_definition) - length(replace(v_definition, v_bad, ''))) / length(v_bad);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Unexpected get_public_catalog alias anchors: found %, expected 2', v_count;
  END IF;

  v_definition := replace(v_definition, v_bad, v_good);
  EXECUTE v_definition;

  v_definition := pg_get_functiondef(v_oid);
  IF position(v_bad IN v_definition) > 0
     OR (length(v_definition) - length(replace(v_definition, v_good, ''))) / length(v_good) < 2 THEN
    RAISE EXCEPTION 'get_public_catalog unique-size alias correction did not verify';
  END IF;
END;
$migration$;

COMMIT;
