import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  patchPrivateSandboxAdminHtmlForPreview,
  patchPrivateSandboxIntegrationForPreview,
  validatePrivateSandboxPreviewOrigin
} from './private_sandbox_admin_preview_origin.mjs';

const root = process.cwd();
const output = path.join(root, 'dist', 'private-sandbox-admin');
const previewOrigin = validatePrivateSandboxPreviewOrigin(process.env.SIREVYA_PRIVATE_ADMIN_ORIGIN);

execFileSync(process.execPath, ['scripts/build_private_sandbox_admin.mjs'], {
  cwd: root,
  stdio: 'inherit'
});

const adminPath = path.join(output, 'admin.html');
const integrationPath = path.join(output, 'admin', 'private-sandbox-integration.js');
const adminSource = await fs.readFile(adminPath, 'utf8');
const integrationSource = await fs.readFile(integrationPath, 'utf8');

await fs.writeFile(adminPath, patchPrivateSandboxAdminHtmlForPreview(adminSource, previewOrigin), 'utf8');
await fs.writeFile(
  integrationPath,
  patchPrivateSandboxIntegrationForPreview(integrationSource, previewOrigin),
  'utf8'
);

// Recovery Wompi stays local-only; it is never copied into a web preview.
await fs.rm(path.join(output, 'recovery'), { recursive: true, force: true });

await fs.writeFile(
  path.join(output, 'PRIVATE-ONLY.txt'),
  [
    'Private Sirevya Sandbox admin preview.',
    'Exact HTTPS origin allowlisted: ' + previewOrigin,
    'Supabase project: xfrxvpzmderenmudegqt',
    'Requires an authenticated authorized admin session.',
    'Wompi recovery tools are excluded from this web preview.',
    'No Production project, credentials, payments, or storefront route are included.',
    'Keep robots.txt Disallow and noindex,nofollow. Never deploy to Production or public Pages.'
  ].join('\n') + '\n',
  'utf8'
);

await fs.writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');

const html = await fs.readFile(adminPath);
const digest = createHash('sha256').update(html).digest('hex');
await fs.writeFile(path.join(output, 'PRIVATE-ADMIN.sha256'), digest + '  admin.html\n', 'utf8');

const files = [];
async function walk(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('El bundle privado no puede contener enlaces simbólicos.');
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative);
    else if (entry.isFile()) files.push(relative);
    else throw new Error('Entrada inesperada en el bundle privado: ' + relative);
  }
}
await walk(output);

if (files.some(file => /^recovery\//.test(file))) {
  throw new Error('El preview web no debe incluir herramientas de recuperación Wompi.');
}
if (!html.toString('utf8').includes(previewOrigin)) {
  throw new Error('El origen exacto no quedó reflejado en el panel generado.');
}
if (!files.includes('admin/private-sandbox-integration.js')) {
  throw new Error('Falta la integración privada de autorización.');
}

console.log('Bundle privado Sandbox preparado para preview HTTPS exacto.');
console.log('Origen autorizado:', previewOrigin);
console.log('Proyecto Supabase:', 'xfrxvpzmderenmudegqt');
console.log('Recovery Wompi web: EXCLUIDO');
console.log('Archivos:', files.length);
console.log('Salida local:', output);
console.log('No se realizó deploy, publicación ni escritura remota.');
