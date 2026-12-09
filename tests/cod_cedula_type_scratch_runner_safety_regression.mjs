import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runner = resolve(root, 'tests/run_cod_cedula_type_rpc_scratch.sh');
const result = spawnSync('bash', [runner], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, SCRATCH_PGHOST: '192.0.2.1' }
});

assert.equal(result.status, 2, 'the runner must reject a non-loopback database host');
assert.match(result.stderr, /SCRATCH_PGHOST debe ser loopback/,
  'the rejection must explain that only loopback scratch is allowed');
assert.doesNotMatch(result.stdout + result.stderr, /CREATE DATABASE|DROP DATABASE/,
  'the external-host rejection must happen before any database operation');

console.log('PASS cod_cedula_type_scratch_runner_safety_regression: external PostgreSQL hosts are rejected before connection.');
