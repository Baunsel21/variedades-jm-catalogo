-- Keep the editorial homepage concise: show two curated products before the "Ver más" action.
-- Preserve the selected product IDs and every other homepage setting.
BEGIN;

UPDATE public.store_settings AS settings
SET homepage_config = jsonb_set(
  settings.homepage_config,
  '{sections}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN section.value->>'key' = 'best_sellers'
          THEN jsonb_set(section.value, '{product_limit}', '2'::jsonb, true)
        ELSE section.value
      END
      ORDER BY section.ordinality
    )
    FROM jsonb_array_elements(settings.homepage_config->'sections')
      WITH ORDINALITY AS section(value, ordinality)
  ),
  true
)
WHERE settings.id = 1
  AND jsonb_typeof(settings.homepage_config->'sections') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(settings.homepage_config->'sections') AS section(value)
    WHERE section.value->>'key' = 'best_sellers'
  );

COMMIT;
