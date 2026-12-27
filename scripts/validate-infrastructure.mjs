import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

// Inventory every runner, not a curated allowlist; include all requested client
// and cluster-control command names so new references are automatically visible.
const runners = walk(path.join(root, 'tests'))
  .filter((file) => /^run.*\.sh$/.test(path.basename(file)))
  .sort();
assert.ok(runners.length > 0, 'Se encontraron runners tests/run*.sh.');
const commandNames = ['psql', 'createdb', 'dropdb', 'initdb', 'pg_ctl', 'pg_ctlcluster', 'pg_lsclusters', 'pg_isready', 'pg_createcluster', 'pg_dropcluster', 'service', 'systemctl', 'sudo'];
const inventory = new Map(commandNames.map((command) => [command, []]));
const sources = new Map();
for (const file of runners) {
  const source = fs.readFileSync(file, 'utf8');
  const relative = path.relative(root, file);
  sources.set(relative, source);
  const syntax = spawnSync('bash', ['-n', file], { cwd: root, encoding: 'utf8' });
  assert.equal(syntax.status, 0, `${relative}: ${syntax.stderr}`);
  for (const command of commandNames) {
    const commandReference = command === 'service'
      ? /\bservice\s+postgresql\b/
      : command === 'systemctl'
        ? /\bsystemctl\s+(?:start|stop|restart|reload)\s+postgresql\b/
        : new RegExp(`\\b${command}\\b`);
    if (commandReference.test(source)) {
      inventory.get(command).push(relative);
    }
  }
}
console.log(`PASS: sintaxis Bash estática para los ${runners.length} runners tests/run*.sh.`);
console.log('Inventario de todos los runners:');
for (const file of runners) console.log(`  ${path.relative(root, file)}`);
console.log('Inventario completo de comandos PostgreSQL en runners:');
for (const command of commandNames) {
  console.log(`  ${command}: ${inventory.get(command).length ? inventory.get(command).join(', ') : '(ninguno)'}`);
}

const directClusterControl = /\b(?:pg_ctlcluster|pg_lsclusters|pg_ctl|initdb|pg_isready|pg_createcluster|pg_dropcluster)\b|\bservice\s+postgresql\b|\bsystemctl\s+(?:start|stop|restart|reload)\s+postgresql\b|\bsudo\s+-u\s+postgres\b/;
const unsafeEndpointAssignment = /\b(?:export\s+|local\s+|readonly\s+)?(?:PGHOST|PGHOSTADDR|PGPORT|PGDATABASE|PGUSER|PGSOCKET|SCRATCH_PGDATABASE|SCRATCH_PGSOCKET)\s*=/;
const connectionClients = /\b(?:psql|createdb|dropdb)\b/;
for (const [relative, source] of sources) {
  const blocked = /^#![^\n]*\n(?:[^\n]*\n){0,2}[^\n]*BLOQUEADO[^\n]*\nexit 2\s*$/m.test(source);
  if (blocked) {
    assert.doesNotMatch(source, connectionClients, `${relative}: runner bloqueado no debe conservar código SQL inaccesible.`);
    continue;
  }
  if (!connectionClients.test(source)) continue;
  if (relative === 'tests/run_storefront_marketing_analytics_scratch.sh') {
    // This runner owns a native cluster under a unique temp directory; verify
    // each isolation boundary instead of banning its required initdb/pg_ctl calls.
    assert.match(source, /candidate="\/usr\/lib\/postgresql\/\$\{major\}\/bin"/,
      `${relative}: solo acepta binarios PostgreSQL instalados en rutas conocidas.`);
    assert.match(source, /TMP_DIR="\$\(mktemp -d "\$\{TMPDIR:-\/tmp\}\/sirevya-analytics-pg-scratch\.XXXXXX"\)"/,
      `${relative}: el clúster debe crearse en un directorio temporal único.`);
    assert.match(source, /PG_DATA="\$\{TMP_DIR\}\/data"/,
      `${relative}: PGDATA debe quedar dentro del directorio temporal propio.`);
    assert.match(source, /"\$\{BIN_DIR\}\/initdb" -D "\$PG_DATA"/,
      `${relative}: initdb debe inicializar únicamente el PGDATA privado.`);
    assert.match(source, /"\$\{BIN_DIR\}\/pg_ctl" -D "\$PG_DATA"/,
      `${relative}: pg_ctl debe operar únicamente sobre el PGDATA privado.`);
    assert.match(source, /-h 127\.0\.0\.1 .*listen_addresses=127\.0\.0\.1/,
      `${relative}: el servidor scratch solo puede escuchar en localhost.`);
    assert.match(source, /--host=127\.0\.0\.1 --port="\$PORT"/,
      `${relative}: psql debe fijar el endpoint localhost y puerto efímero.`);
    assert.match(source, /trap cleanup EXIT/,
      `${relative}: el cleanup debe ejecutarse también ante fallos.`);
    assert.match(source, /rm -rf -- "\$TMP_DIR"/,
      `${relative}: el cleanup debe limitarse al directorio temporal propio.`);
    assert.doesNotMatch(source, unsafeEndpointAssignment,
      `${relative}: no debe permitir endpoints heredados configurables.`);
    assert.doesNotMatch(source, /SCRATCH_PGDATABASE|SCRATCH_PGSOCKET/,
      `${relative}: no se aceptan bases o sockets arbitrarios de entorno.`);
    const executableSource = source.split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('#') && !line.trim().startsWith('echo "SKIP:'))
      .join('\n')
      .replaceAll('${candidate}/initdb', 'PRIVATE_INITDB')
      .replaceAll('${candidate}/pg_ctl', 'PRIVATE_PG_CTL')
      .replaceAll('"${BIN_DIR}/initdb"', 'PRIVATE_INITDB')
      .replaceAll('"${BIN_DIR}/pg_ctl"', 'PRIVATE_PG_CTL');
    assert.doesNotMatch(executableSource, directClusterControl,
      `${relative}: no debe descubrir ni gestionar clústeres PostgreSQL del sistema.`);
    continue;
  }
  assert.doesNotMatch(source, directClusterControl, `${relative}: no debe gestionar ni descubrir el clúster del sistema.`);
  assert.doesNotMatch(source, unsafeEndpointAssignment, `${relative}: no debe definir un endpoint PostgreSQL heredado.`);
  assert.doesNotMatch(source, /SCRATCH_PGDATABASE|SCRATCH_PGSOCKET/, `${relative}: no se acepta una base/socket de entorno arbitrario.`);
  const hasPrivateHelper = source.includes('scratch_postgres_isolation.sh');
  const hasVerifiedCiHelper = source.includes('postgres17_ci_scratch_database.sh');
  const hasCiGuard = source.includes('postgres17_ci_scratch_guard.sh');
  assert.ok(hasPrivateHelper || hasVerifiedCiHelper || hasCiGuard, `${relative}: cliente PostgreSQL sin helper de scratch verificado.`);
  if (hasCiGuard && !hasVerifiedCiHelper) {
    assert.ok(source.includes('sirevya_require_postgres17_ci_scratch'), `${relative}: el guard CI no se exige antes de SQL.`);
  }
  const executableSource = source.split(/\r?\n/).filter((line) => !line.trim().startsWith('#')).join('\n');
  const helperPosition = Math.min(
    ...['scratch_postgres_isolation.sh', 'postgres17_ci_scratch_database.sh', 'postgres17_ci_scratch_guard.sh']
      .map((token) => executableSource.indexOf(token)).filter((position) => position >= 0),
  );
  const firstClient = executableSource.search(/\b(?:psql|createdb|dropdb)\b/);
  assert.ok(helperPosition >= 0 && helperPosition < firstClient, `${relative}: el helper debe cargarse antes del primer cliente.`);
  if (hasVerifiedCiHelper) {
    assert.ok(source.includes('scratch_pg_install_exit_trap'), `${relative}: falta cleanup automático de DB/temp scratch CI.`);
  } else if (hasCiGuard) {
    assert.match(source, /trap\s+cleanup\s+EXIT/, `${relative}: el cleanup debe ejecutarse aun si falla el test.`);
  } else {
    assert.ok(source.includes('scratch_pg_install_exit_trap') || source.includes('scratch_pg_cleanup'),
      `${relative}: falta cleanup del clúster privado scratch.`);
  }
}

const localHelper = read('tests/scratch_postgres_isolation.sh');
assert.match(localHelper, /scratch_pg_reject_inherited_database_environment \|\| exit 2/,
  'El helper local rechaza endpoints heredados al cargarse.');
assert.match(localHelper, /real_data.*==.*real_base\/data/,
  'El helper local verifica el PGDATA privado antes de limpiar.');
assert.match(localHelper, /--host=\"\$SCRATCH_PG_SOCKET\" --port=\"\$SCRATCH_PG_PORT\"/,
  'Los clientes locales fuerzan el socket/puerto privados.');
assert.match(localHelper, /rm -rf -- "\$SCRATCH_PG_BASE"/,
  'El cleanup local solo elimina la base temporal scratch validada.');

const ciGuard = read('tests/postgres17_ci_scratch_guard.sh');
assert.match(ciGuard, /RUNNER_ENVIRONMENT.*github-hosted/,
  'El gate no confía solo en CI/GITHUB_ACTIONS: exige la identidad del runner hosted.');
assert.match(ciGuard, /RUNNER_TEMP.*home\/runner\/work\/_temp/,
  'El gate verifica una ruta runtime real del runner.');
for (const signal of ['data_directory', 'listen_addresses', 'system_identifier', 'inet_server_addr()', 'current_setting(\'port\')']) {
  assert.ok(ciGuard.includes(signal), `El gate verifica la señal del destino ${signal}.`);
}
assert.match(ciGuard, /--host=127\.0\.0\.1 --port=5432 --username=postgres/,
  'El guard CI fija el endpoint al servicio publicado localmente.');
assert.match(ciGuard, /solo se elimina una base scratch creada por este runner/,
  'La limpieza CI exige registro de propiedad del DB.');
assert.doesNotMatch(read('tests/run_cod_cedula_type_rpc_scratch.sh'), /pg_lsclusters|pg_ctlcluster|pg_ctl|service\s+postgresql/,
  'El runner cod-cédula no conserva ruta de inicio de clúster.');

const adminInventory = read('tests/run_admin_inventory_order_scratch.sh');
assert.ok(adminInventory.includes('postgres17_ci_scratch_database.sh') && adminInventory.includes('scratch_postgres_isolation.sh'),
  'Admin inventory usa servicio CI verificado o PostgreSQL privado local.');
const pushRace = read('tests/run_admin_push_lease_renewal_pg16_scratch.sh');
assert.ok(pushRace.includes('scratch_postgres_isolation.sh'), 'La carrera Push usa el helper local de identidad.');
assert.ok(!pushRace.includes('\\! touch'), 'La carrera Push no usa escape de shell psql.');

const regression = spawnSync(process.execPath, ['tests/postgres17_ci_scratch_database_regression.mjs'], {
  cwd: root, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !name.startsWith('PG') && !name.startsWith('SCRATCH_PG') && !['DATABASE_URL', 'SUPABASE_DB_URL'].includes(name))),
});
assert.equal(regression.status, 0, `Regresión mock/static PostgreSQL CI: ${regression.stderr}\n${regression.stdout}`);
process.stdout.write(regression.stdout);
process.stderr.write(regression.stderr);
const migrationSourceRegression = spawnSync(process.execPath, ['tests/sandbox_applied_migration_source_hash_regression.mjs'], {
  cwd: root, encoding: 'utf8',
});
assert.equal(migrationSourceRegression.status, 0,
  `Sandbox applied migration SQL fingerprints: ${migrationSourceRegression.stderr}\n${migrationSourceRegression.stdout}`);
process.stdout.write(migrationSourceRegression.stdout);
process.stderr.write(migrationSourceRegression.stderr);

const runtimeBootstrapRegression = spawnSync(process.execPath, ['tests/runtime_bootstrap_applied_source_regression.mjs'], {
  cwd: root, encoding: 'utf8',
});
assert.equal(runtimeBootstrapRegression.status, 0,
  `Fuentes históricas de bootstrap temporal: ${runtimeBootstrapRegression.stderr}\\n${runtimeBootstrapRegression.stdout}`);
process.stdout.write(runtimeBootstrapRegression.stdout);
process.stderr.write(runtimeBootstrapRegression.stderr);

const disabledBootstrapEdgeRegression = spawnSync(process.execPath, ['tests/runtime_bootstrap_edge_function_disabled_regression.mjs'], {
  cwd: root, encoding: 'utf8',
});
assert.equal(disabledBootstrapEdgeRegression.status, 0,
  `Edge bootstrap temporal desactivado: ${disabledBootstrapEdgeRegression.stderr}\\n${disabledBootstrapEdgeRegression.stdout}`);
process.stdout.write(disabledBootstrapEdgeRegression.stdout);
process.stderr.write(disabledBootstrapEdgeRegression.stderr);

console.log('PASS: inventario dinámico y guardas de aislamiento PostgreSQL comprobados; solo mocks estáticos, sin servicios reales.');

const migrationSources = spawnSync(process.execPath, ['tests/production_applied_migration_source_hash_regression.mjs'], {
  cwd: root,
  encoding: 'utf8',
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !name.startsWith('PG') && !name.startsWith('SCRATCH_PG') && !['DATABASE_URL', 'SUPABASE_DB_URL'].includes(name))),
});
assert.equal(migrationSources.status, 0,
  `Fuentes históricas aplicadas en Producción: ${migrationSources.stderr}\\n${migrationSources.stdout}`);
process.stdout.write(migrationSources.stdout);
process.stderr.write(migrationSources.stderr);
console.log('PASS: 24 fuentes SQL locales coinciden con las huellas exactas de Producción; sin conexión a Supabase ni DDL.');
