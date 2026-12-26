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
const salesHistoryWorkflow = fs.readFileSync(path.join(root, '.github/workflows/admin-sales-history-pg17-scratch.yml'), 'utf8');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sirevya-pg-isolation-mock-'));
try {
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  const marker = path.join(temp, 'psql-invoked');
  const clientLog = path.join(temp, 'client-arguments.log');
  const mockClient = [
    '#!/bin/sh',
    'printf invoked > "$MOCK_PSQL_MARKER"',
    'printf "client=%s\\n" "$0" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "arg=%s\\n" "$@" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGHOST=%s\\n" "${PGHOST-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGHOSTADDR=%s\\n" "${PGHOSTADDR-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGPORT=%s\\n" "${PGPORT-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGDATABASE=%s\\n" "${PGDATABASE-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGUSER=%s\\n" "${PGUSER-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "PGPASSWORD=%s\\n" "${PGPASSWORD-<unset>}" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "END\\n" >> "$MOCK_PG_CLIENT_LOG"',
    'printf "mock-query-result\\n"',
    'exit "${MOCK_PSQL_EXIT:-91}"',
    '',
  ].join('\n');
  for (const name of ['psql', 'createdb', 'dropdb'])
    fs.writeFileSync(path.join(bin, name), mockClient, { mode: 0o700 });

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

  const externalClients = spawnSync('bash', ['-c', [
    'source tests/postgres17_ci_scratch_guard.sh',
    'SCRATCH_PGPASSWORD=sirevya_scratch_only',
    'SCRATCH_PG_CI_DATABASES=()',
    'SCRATCH_PG_DATABASE=',
    'sirevya_ci_assert_target(){ return 0; }',
    'sirevya_ci_query sirevya_query_probe "SELECT 1"',
    'sirevya_ci_create_database sirevya_database_probe',
    'sirevya_ci_psql -c "SELECT 2"',
    'sirevya_ci_drop_database sirevya_database_probe',
  ].join('; ')], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...cleanEnvironment,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      MOCK_PSQL_MARKER: marker,
      MOCK_PG_CLIENT_LOG: clientLog,
      MOCK_PSQL_EXIT: '0',
      PGHOST: '198.51.100.10',
      PGHOSTADDR: '198.51.100.10',
      PGPORT: '6543',
      PGDATABASE: 'unsafe_database',
      PGUSER: 'unsafe_user',
    },
  });
  assert.equal(externalClients.status, 0, `Los wrappers deben ejecutar clientes externos resueltos por ruta: ${externalClients.stderr}`);
  const registeredScratchPsql = spawnSync('bash', ['-c', [
    'source tests/postgres17_ci_scratch_guard.sh',
    'SCRATCH_PGPASSWORD=sirevya_scratch_only',
    'SCRATCH_PG_CI_DATABASES=(sirevya_registered_probe)',
    'SCRATCH_PG_DATABASE=sirevya_registered_probe',
    'sirevya_ci_assert_target(){ return 0; }',
    'sirevya_ci_psql --dbname=sirevya_registered_probe -c "SELECT 3"',
  ].join('; ')], {
    cwd: root,
    encoding: 'utf8',
    env: { ...cleanEnvironment, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, MOCK_PSQL_MARKER: marker,
      MOCK_PG_CLIENT_LOG: clientLog, MOCK_PSQL_EXIT: '0' },
  });
  assert.equal(registeredScratchPsql.status, 0,
    `psql debe aceptar una base sirevya_ registrada usando el validador declarado: ${registeredScratchPsql.stderr}`);
  const registeredScratchDrop = spawnSync('bash', ['-c', [
    'source tests/postgres17_ci_scratch_guard.sh',
    'SCRATCH_PGPASSWORD=sirevya_scratch_only',
    'SCRATCH_PG_CI_DATABASES=(sirevya_active_probe sirevya_cleanup_probe)',
    'SCRATCH_PG_DATABASE=sirevya_active_probe',
    'sirevya_ci_assert_target(){ return 0; }',
    'sirevya_ci_drop_database sirevya_cleanup_probe',
    'printf "ACTIVE=%s|REGISTERED=%s\\n" "$SCRATCH_PG_DATABASE" "${SCRATCH_PG_CI_DATABASES[*]}"',
  ].join('; ')], {
    cwd: root,
    encoding: 'utf8',
    env: { ...cleanEnvironment, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      MOCK_PG_CLIENT_LOG: clientLog, MOCK_PSQL_EXIT: '0' },
  });
  assert.equal(registeredScratchDrop.status, 0,
    `Eliminar una base scratch registrada que no es la activa debe finalizar correctamente: ${registeredScratchDrop.stderr}`);
  assert.ok(registeredScratchDrop.stdout.includes('ACTIVE=sirevya_active_probe|REGISTERED=sirevya_active_probe'),
    'La limpieza elimina solo el registro de la base borrada y conserva intacta la conexión scratch activa.');
  const clientInvocations = fs.readFileSync(clientLog, 'utf8');
  assert.ok(clientInvocations.includes(`client=${path.join(bin, 'psql')}\n`));
  assert.ok(clientInvocations.includes(`client=${path.join(bin, 'createdb')}\n`));
  assert.ok(clientInvocations.includes(`client=${path.join(bin, 'dropdb')}\n`));
  assert.ok(clientInvocations.includes('arg=--host=127.0.0.1\n') && clientInvocations.includes('arg=--port=5432\n'));
  assert.ok(clientInvocations.includes('arg=--username=postgres\n'));
  assert.ok(clientInvocations.includes('arg=--dbname=sirevya_query_probe\n') && clientInvocations.includes('arg=sirevya_database_probe\n'));
  assert.doesNotMatch(clientInvocations, /^arg=command$/m, 'env recibe directamente el binario externo, no el builtin command.');
  for (const name of ['PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER'])
    assert.ok(clientInvocations.includes(`${name}=<unset>\n`), `${name} heredado no llega al cliente ejecutado por env.`);
  assert.ok(clientInvocations.includes('PGPASSWORD=sirevya_scratch_only\n'), 'La contraseña sintética aprobada sí llega al cliente PostgreSQL.');

  const targetPrefix = '170012|/var/lib/postgresql/data|*|postgres|postgres|7723468510227464230|5432|';
  for (const [address, expectedStatus] of [['172.18.0.2/32', 0], ['172.18.0.2', 0], ['192.0.2.1/32', 1], ['172.18.0.2/24', 1]]) {
    const targetProbe = spawnSync('bash', ['-c',
      'source tests/postgres17_ci_scratch_guard.sh; sirevya_ci_validate_target_observation "$1" postgres',
      'mock-target', `${targetPrefix}${address}`], { cwd: root, encoding: 'utf8', env: cleanEnvironment });
    assert.equal(targetProbe.status, expectedStatus, `La observación del servicio PostgreSQL con address=${address} debe ${expectedStatus ? 'rechazarse' : 'aceptarse'}.`);
  }

  assert.match(guard, /RUNNER_ENVIRONMENT.*github-hosted/);
  assert.match(guard, /type -P/);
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
  const pgdataCheck = salesHistoryWorkflow.indexOf('if [[ "${PGDATA:-}" != "/var/lib/postgresql/data" || "${PG_MAJOR:-}" != "17"');
  const pgdataUnset = salesHistoryWorkflow.indexOf('unset PGDATA PG_MAJOR PG_VERSION PG_SHA256');
  const salesSqlRunner = salesHistoryWorkflow.indexOf('bash tests/run_admin_sales_history_rpc_scratch.sh');
  assert.ok(pgdataCheck >= 0 && pgdataCheck < pgdataUnset && pgdataUnset < salesSqlRunner,
    'El workflow valida y retira variables conocidas del contenedor antes del runner; cualquier otra PG* queda rechazada por el guard.');
  assert.match(salesHistoryWorkflow.slice(pgdataCheck, pgdataUnset), /PG_VERSION[\s\S]*?PG_SHA256[\s\S]*?exit 2/,
    'Los metadatos de versión/imagen PostgreSQL 17 se validan antes de retirar PGDATA e iniciar SQL.');
  console.log('PASS postgres17 CI scratch mock/static regression: binarios externos por ruta absoluta; destinos fijos; inet /32 del contenedor aceptada y direcciones ajenas rechazadas; metadatos PG validados antes de SQL.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
