import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const source = fs.readFileSync(path.join(root, 'admin-notifications.js'), 'utf8');
assert.match(source, /requestAdminNotificationPermission/);
assert.match(source, /Notification\.requestPermission/);
assert.match(source, /SIREVYA_ADMIN_NOTIFICATION_DEDUPE/);
assert.match(source, /seen\.has\(id\)/);
assert.doesNotMatch(source, /phone|telefono|address|direccion|email|correo/i, 'no guardar PII');
assert.doesNotMatch(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /admin-notifications\.js/);
console.log('PASS admin_local_notifications_regression');
