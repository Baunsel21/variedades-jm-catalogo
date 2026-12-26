import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const requested = process.argv[2] ?? '--suite=all';
const suite = requested.startsWith('--suite=') ? requested.slice('--suite='.length) : requested;
// WhatsApp null-price and complete-message-batch regressions are part of the contracts suite.
const suites = {
  contracts: ['scripts/validate-contracts.mjs'],
  infrastructure: ['scripts/validate-infrastructure.mjs'],
  all: ['scripts/validate-contracts.mjs', 'scripts/validate-infrastructure.mjs'],
};

if (!Object.hasOwn(suites, suite)) {
  console.error('Uso: node scripts/validate.mjs [--suite=contracts|infrastructure|all]');
  process.exit(2);
}

for (const script of suites[suite]) {
  console.log(`\n== ${suite}: ${path.relative(root, path.join(root, script))} ==`);
  const result = spawnSync(process.execPath, [path.join(root, script)], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`No se pudo iniciar ${script}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log(`\nPASS: suite ${suite} completada.`);
