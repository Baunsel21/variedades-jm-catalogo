import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const runner = new URL('./run_admin_product_cas_pos_scratch.sh', import.meta.url);
const pg17 = '/usr/lib/postgresql/17/bin';
if (!['initdb', 'pg_ctl', 'postgres', 'pg_controldata', 'psql', 'createdb', 'dropdb'].every(bin => existsSync(`${pg17}/${bin}`))) {
  console.log('NOTE: PostgreSQL 17 scratch omitido; no están instalados todos los binarios nativos PostgreSQL 17.');
} else {
  const result = spawnSync('bash', [runner.pathname], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('PASS admin_product_cas_pos_scratch_regression: migración local y SQL ejecutados solo en PostgreSQL 17 scratch cuando está disponible.');
