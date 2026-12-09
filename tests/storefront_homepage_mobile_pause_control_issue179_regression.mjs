import assert from 'node:assert/strict';
import fs from 'node:fs';

const experienceCss = fs.readFileSync(new URL('../sandbox/storefront-experience-finish.css', import.meta.url), 'utf8');
const homepageJs = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const mobileLayoutStart = experienceCss.indexOf('/* Mobile editorial layout aligned with the approved tall, full-bleed Sirevya reference. */');
assert.notEqual(mobileLayoutStart, -1, 'the live mobile homepage layout marker is present');
const mobileLayout = experienceCss.slice(mobileLayoutStart);

assert.match(mobileLayout, /\.homepage-slider-controls\s+\.homepage-slider-arrow\s*\{\s*display:\s*none;\s*\}/,
  'mobile keeps the intentionally hidden carousel arrows');
assert.doesNotMatch(mobileLayout, /\.homepage-slider-controls\s+\.homepage-slider-toggle\s*,\s*\.homepage-slider-controls\s+\.homepage-slider-arrow\s*\{\s*display:\s*none/i,
  'mobile must not hide the pause control together with the arrows');

const toggleRule = mobileLayout.match(/\.homepage-slider-controls\s+\.homepage-slider-toggle\s*\{([^}]*)\}/);
assert.ok(toggleRule, 'mobile gives the pause control a dedicated visible treatment');
assert.match(toggleRule[1], /display:\s*inline-flex/,
  'the pause control remains available to touch and keyboard users');
assert.match(toggleRule[1], /background:\s*rgba\(255,\s*255,\s*255,\s*\.96\)/,
  'the label has a near-opaque surface over variable hero imagery');
assert.match(toggleRule[1], /color:\s*#7b1730/i,
  'the pause label uses the Ruby foreground for legibility');
assert.match(homepageJs, /data-slider-toggle/,
  'the live carousel continues to render its pause/resume control for multiple slides');
assert.match(homepageJs, /aria-label=\"Pausar rotación automática\"/,
  'the pause control retains its accessible name');

console.log('storefront_homepage_mobile_pause_control_issue179_regression: OK');
