import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const migrationPath = 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209204557_sandbox_homepage_category_options_20261209.sql';
const baseMigrationPath = 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql';
const fixturePath = fs.existsSync('fixtures/storefront_homepage_scratch_setup.sql')
  ? 'fixtures/storefront_homepage_scratch_setup.sql'
  : 'tests/fixtures/storefront_homepage_scratch_setup.sql';
const migration = fs.readFileSync(migrationPath, 'utf8');

assert.match(migration, /to_regprocedure\('auth\.uid\(\)'\)/, 'preflight must require auth.uid()');
assert.match(migration, /to_regprocedure\('public\.is_store_admin\(\)'\)/, 'preflight must require public.is_store_admin()');
assert.match(migration, /to_regclass\('public\.categories'\)/, 'preflight must require public.categories');
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_get_homepage_category_options\(\)/);
assert.match(migration, /RETURNS jsonb/);
assert.match(migration, /SECURITY DEFINER\s+SET search_path = pg_catalog/i);
assert.match(migration, /auth\.uid\(\) IS NULL OR public\.is_store_admin\(\) IS DISTINCT FROM true/);
assert.match(migration, /jsonb_build_object\('category_id',c\.id::text,'name',c\.name\)\s+ORDER BY c\.name,c\.id/);
assert.match(migration, /COALESCE\([\s\S]*'\[\]'::jsonb/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.admin_get_homepage_category_options\(\)\s+FROM PUBLIC, anon, authenticated, service_role/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.admin_get_homepage_category_options\(\) TO authenticated/);
assert.doesNotMatch(migration, /^\s*(?:CREATE|ALTER|DROP)\s+TABLE\b|^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE)\b|^\s*(?:CREATE|ALTER|DROP)\s+POLICY\b/im, 'migration must not change tables, data, or RLS');
assert.doesNotMatch(migration, /^\s*CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+public\.(?!admin_get_homepage_category_options\b)/im, 'migration must not create or replace existing RPCs');

function run(program, args, options = {}) {
  try {
    return execFileSync(program, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
  } catch (error) {
    const stderr = error.stderr?.toString?.() ?? '';
    const stdout = error.stdout?.toString?.() ?? '';
    throw new Error(`${program} ${args.join(' ')} failed\n${stderr}\n${stdout}`, { cause: error });
  }
}

function runLocalPostgresScratch() {
  let bindir;
  try {
    bindir = run('pg_config', ['--bindir']).trim();
  } catch {
    console.log('NOTE: PostgreSQL scratch skipped; pg_config unavailable.');
    return;
  }
  const major = run('pg_config', ['--version']).match(/PostgreSQL (\d+)/)?.[1];
  if (major !== '17') {
    console.log(`NOTE: PostgreSQL scratch skipped; local PostgreSQL 17 required (found ${major ?? 'unknown'}).`);
    return;
  }
  for (const bin of ['initdb', 'pg_ctl', 'postgres', 'psql']) {
    if (!fs.existsSync(path.join(bindir, bin))) {
      console.log(`NOTE: PostgreSQL scratch skipped; ${bin} unavailable.`);
      return;
    }
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'storefront-category-options-scratch.'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  fs.mkdirSync(socket);
  const user = process.env.USER || run('id', ['-un']).trim();
  const port = run('python3', ['-c', "import socket\ns=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1]); s.close()"] ).trim();
  const env = { ...process.env };
  for (const key of ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS']) delete env[key];
  env.PGHOST = socket;
  env.PGPORT = port;
  env.PGUSER = user;
  let started = false;
  const psql = (args) => run('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { env });

  const relationSnapshotQuery = String.raw`
SELECT jsonb_build_object(
  'relations',COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'name',c.relname,'kind',c.relkind,'owner',c.relowner,
      'acl',c.relacl::text,'rowsecurity',c.relrowsecurity,'forcerowsecurity',c.relforcerowsecurity,
      'persistence',c.relpersistence,'options',c.reloptions
    ) ORDER BY n.nspname,c.relname)
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p','v','m','i','S','f')
  ),'[]'::jsonb),
  'columns',COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'table',c.relname,'name',a.attname,'number',a.attnum,
      'type',pg_catalog.format_type(a.atttypid,a.atttypmod),'notnull',a.attnotnull,
      'identity',a.attidentity,'generated',a.attgenerated,'default',pg_catalog.pg_get_expr(d.adbin,d.adrelid)
    ) ORDER BY n.nspname,c.relname,a.attnum)
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p','v','m','f')
      AND a.attnum>0 AND NOT a.attisdropped
  ),'[]'::jsonb),
  'constraints',COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'table',c.relname,'name',k.conname,
      'definition',pg_catalog.pg_get_constraintdef(k.oid,true),'validated',k.convalidated,
      'deferrable',k.condeferrable,'deferred',k.condeferred
    ) ORDER BY n.nspname,c.relname,k.conname)
    FROM pg_catalog.pg_constraint k
    JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','auth','storage')
  ),'[]'::jsonb),
  'policies',COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'table',c.relname,'name',p.polname,'command',p.polcmd,
      'permissive',p.polpermissive,'roles',p.polroles,'using',pg_catalog.pg_get_expr(p.polqual,p.polrelid),
      'check',pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)
    ) ORDER BY n.nspname,c.relname,p.polname)
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','auth','storage')
  ),'[]'::jsonb),
  'existing_functions',COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'schema',n.nspname,'name',p.proname,'identity',pg_catalog.pg_get_function_identity_arguments(p.oid),
      'oid',p.oid,'owner',p.proowner,'definition',pg_catalog.pg_get_functiondef(p.oid),
      'acl',p.proacl::text,'config',p.proconfig,'security_definer',p.prosecdef
    ) ORDER BY n.nspname,p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid))
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','auth','storage') AND p.proname<>'admin_get_homepage_category_options'
  ),'[]'::jsonb)
)::text`;

  function tableDataSnapshot() {
    const names = psql(['-A', '-t', '-d', 'postgres', '-c', "SELECT table_schema||'.'||table_name FROM information_schema.tables WHERE table_schema IN ('public','auth','storage') AND table_type='BASE TABLE' ORDER BY 1"])
      .trim().split('\n').filter(Boolean);
    return names.map((qualifiedName) => {
      const [schema, table] = qualifiedName.split('.');
      const query = `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text FROM "${schema}"."${table}" AS t`;
      return [qualifiedName, psql(['-A', '-t', '-d', 'postgres', '-c', query]).trim()];
    });
  }

  function invariantsSnapshot() {
    return {
      schemaAndSecurity: psql(['-A', '-t', '-d', 'postgres', '-c', relationSnapshotQuery]).trim(),
      tableData: tableDataSnapshot(),
    };
  }

  try {
    run(path.join(bindir, 'initdb'), ['-D', data, '--no-locale', '--auth-local=trust', '--auth-host=reject', `--username=${user}`], { env });
    run(path.join(bindir, 'pg_ctl'), ['-D', data, '-o', `-F -h '' -k ${socket} -p ${port}`, '-l', path.join(root, 'postgres.log'), '-w', 'start'], { env });
    started = true;
    psql(['-d', 'postgres', '-f', fixturePath]);
    psql(['-d', 'postgres', '-f', baseMigrationPath]);

    const before = invariantsSnapshot();
    psql(['-d', 'postgres', '-f', migrationPath]);
    const afterFirstApply = invariantsSnapshot();
    assert.deepEqual(afterFirstApply, before, 'first apply must not change existing RPC definitions/ACLs, table schema/data, or RLS');

    const functionStateQuery = String.raw`
SELECT jsonb_build_object(
  'oid',p.oid,'owner',p.proowner,'security_definer',p.prosecdef,'volatility',p.provolatile,
  'config',p.proconfig,'acl',p.proacl::text,'definition',pg_catalog.pg_get_functiondef(p.oid)
)::text
FROM pg_catalog.pg_proc p
WHERE p.oid=to_regprocedure('public.admin_get_homepage_category_options()')`;
    const functionStateAfterFirst = psql(['-A', '-t', '-d', 'postgres', '-c', functionStateQuery]).trim();
    psql(['-d', 'postgres', '-f', migrationPath]);
    const afterSecondApply = invariantsSnapshot();
    assert.deepEqual(afterSecondApply, before, 'second apply must remain idempotent and leave existing RPCs, tables, data, and RLS unchanged');
    const functionStateAfterSecond = psql(['-A', '-t', '-d', 'postgres', '-c', functionStateQuery]).trim();
    assert.equal(functionStateAfterSecond, functionStateAfterFirst, 'reapplying the migration must preserve the new RPC definition and ACL');

    const emptyResult = psql(['-A', '-t', '-d', 'postgres', '-c', String.raw`
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT public.admin_get_homepage_category_options()::text;
COMMIT;`]).trim();
    assert.deepEqual(JSON.parse(emptyResult), [], 'an admin must receive an empty JSON array when categories are absent');

    psql(['-d', 'postgres', '-c', "INSERT INTO public.categories(id,name) VALUES (50,'Zeta'),(20,'Alpha'),(10,'Alpha')"]);
    const adminResult = psql(['-A', '-t', '-d', 'postgres', '-c', String.raw`
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT public.admin_get_homepage_category_options()::text;
COMMIT;`]).trim();
    assert.deepEqual(JSON.parse(adminResult), [
      { category_id: '10', name: 'Alpha' },
      { category_id: '20', name: 'Alpha' },
      { category_id: '50', name: 'Zeta' },
    ], 'admin result must contain string IDs and names ordered by name, then ID');

    const aclQuery = String.raw`
SELECT jsonb_build_object(
  'authenticated',has_function_privilege('authenticated','public.admin_get_homepage_category_options()','EXECUTE'),
  'anon',has_function_privilege('anon','public.admin_get_homepage_category_options()','EXECUTE'),
  'service_role',has_function_privilege('service_role','public.admin_get_homepage_category_options()','EXECUTE'),
  'unexpected_grantees',(SELECT count(*) FROM pg_catalog.aclexplode(p.proacl) a
                         WHERE a.privilege_type='EXECUTE'
                           AND a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated'))),
  'public_grantee',(SELECT count(*) FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
)::text
FROM pg_catalog.pg_proc p
WHERE p.oid=to_regprocedure('public.admin_get_homepage_category_options()')`;
    const acl = JSON.parse(psql(['-A', '-t', '-d', 'postgres', '-c', aclQuery]).trim());
    assert.deepEqual(acl, {
      authenticated: true,
      anon: false,
      service_role: false,
      unexpected_grantees: 0,
      public_grantee: 0,
    }, 'only authenticated (plus the unavoidable function owner) may execute the new RPC');

    const nonAdminCall = String.raw`
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $non_admin$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.admin_get_homepage_category_options();
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST FAILED: non-admin call was not denied'; END IF;
END
$non_admin$;
COMMIT;`;
    psql(['-d', 'postgres', '-c', nonAdminCall]);

    let anonDenied = false;
    try {
      psql(['-d', 'postgres', '-c', String.raw`
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
SELECT public.admin_get_homepage_category_options();
COMMIT;`]);
    } catch (error) {
      anonDenied = /permission denied for function admin_get_homepage_category_options/i.test(error.message);
      if (!anonDenied) throw error;
    }
    assert.equal(anonDenied, true, 'anon role must be denied by the function ACL');

    console.log('PASS: disposable PostgreSQL 17 scratch applied the base and category-options migration twice; verified empty/admin results, string IDs, name/ID ordering, non-admin and anon denial, restricted ACL, and unchanged existing RPCs, table schema/data, and RLS.');
  } finally {
    if (started) {
      try { run(path.join(bindir, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { env }); } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

runLocalPostgresScratch();
console.log('PASS storefront_homepage_category_options_regression: preflight, admin-only category options RPC contract, restricted execution ACL, idempotence, and no side effects.');
