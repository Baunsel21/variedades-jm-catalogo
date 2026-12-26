import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guard = fs.readFileSync(path.join(root, 'tests/postgres17_ci_scratch_guard.sh'), 'utf8');
const serviceHelper = fs.readFileSync(path.join(root, 'tests/postgres17_ci_scratch_database.sh'), 'utf8');
const localHelper = fs.readFileSync(path.join(root, 'tests/scratch_postgres_isolation.sh'), 'utf8');
const codRunner = fs.readFileSync(path.join(root, 'tests/run_cod_cedula_type_rpc_scratch.sh'), 'utf8');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sirevya-pg-isolation-mock-'));
try {
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const marker = path.join(temp, 'psql-invoked');
  fs.writeFileSync(path.join(bin, 'psql'), '#!/bin/sh\nprintf invoked > "$MOCK_PSQL_MARKER"\nexit 91\n', { mode: 0o700 });

  const cleanEnvironment = { ...process.env };
  for (const name of Object.keys(cleanEnvironment)) {
    if (name.startsWith('PG') || name.startsWith('SCRATCH_PG') ||
        ['DATABASE_URL', 'SUPABASE_DB_URL', 'GITHUB_ACTIONS', 'CI', 'RUNNER_ENVIRONMENT', 'RUNNER_OS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_JOB', 'GITHUB_WORKSPACE', 'RUNNER_TEMP'].includes(name)) {
      delete cleanEnvironment[name];
    }
  }
  const guardCommand = 'source tests/postgres17_ci_scratch_guard.sh; sirevya_require_postgres17_ci_scratch';
  const spoofedCi = spawnSync('bash', ['-c', guardCommand], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...cleanEnvironment,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      MOCK_PSQL_MARKER: marker,
      GITHUB_ACTIONS: 'true',
      CI: 'true',
      SCRATCH_PGHOST: '127.0.0.1',
      SCRATCH_PGPORT: '5432',
      SCRATCH_PGUSER: 'postgres',
      SCRATCH_PGPASSWORD: 'sirevya_scratch_only',
      RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_OS: 'Linux',
      GITHUB_RUN_ID: '12345',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_JOB: 'mock-only',
      GITHUB_WORKSPACE: root,
      RUNNER_TEMP: temp,
    },
  });
  assert.equal(spoofedCi.status, 2, `El guard debe fallar cerrado cuando el runner real no puede probarse: ${spoofedCi.stderr}`);
  assert.match(spoofedCi.stderr, /identidad de ejecución hosted Linux|RUNNER_TEMP/);
  assert.ok(!fs.existsSync(marker), 'El guard no invocó psql durante la negativa mock.');

  const actionsFlagsOnly = spawnSync('bash', ['-c', guardCommand], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...cleanEnvironment,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      MOCK_PSQL_MARKER: marker,
      GITHUB_ACTIONS: 'true',
      CI: 'true',
      SCRATCH_PGHOST: 'example.invalid',
      SCRATCH_PGPORT: '6432',
      SCRATCH_PGUSER: 'arbitrary',
      SCRATCH_PGPASSWORD: 'not-approved',
    },
  });
  assert.equal(actionsFlagsOnly.status, 2, 'GITHUB_ACTIONS y CI no bastan para aceptar un destino.');
  assert.ok(!fs.existsSync(marker), 'El guard abortó antes de cualquier conexión SQL.');

  assert.match(guard, /RUNNER_ENVIRONMENT.*github-hosted/);
  assert.match(guard, /inet_server_addr\(\)/);
  assert.match(guard, /data_directory/);
  assert.match(guard, /system_identifier/);
  assert.match(guard, /--host=127\.0\.0\.1 --port=5432 --username=postgres/);
  assert.match(guard, /sirevya_ci_database_name_is_valid/);
  assert.match(guard, /solo se elimina una base scratch creada por este runner/);
  assert.match(localHelper, /scratch_pg_reject_inherited_database_environment \|\| exit 2/);
  assert.match(localHelper, /--host=\"\$SCRATCH_PG_SOCKET\" --port=\"\$SCRATCH_PG_PORT\"/);
  assert.doesNotMatch(codRunner, /pg_lsclusters|pg_ctlcluster|pg_ctl|service[[:space:]]+postgresql/);
  assert.match(codRunner, /postgres17_ci_scratch_database\.sh/);
  assert.match(serviceHelper, /scratch_pg_drop_database/);
  console.log('PASS postgres17 CI scratch mock/static regression: flags falsificados y entorno sin identidad real se rechazan antes de psql; endpoint, servidor, nombres de base y limpieza scratch se revisan estáticamente.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
