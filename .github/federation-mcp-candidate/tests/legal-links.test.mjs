// The Booksmith app is the plugin's websiteURL. OpenAI review (and users before
// they connect) must reach the four public legal/support pages from the app
// itself, in every view, without signing in. Regression guard for the
// 2026-12-09 audit finding that the app linked only to a Markdown doc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_ASSETS } from '../src/ui-assets.mjs';

const REQUIRED = [
  'https://aifreedomtrust.com/privacy/',
  'https://aifreedomtrust.com/terms/',
  'https://aifreedomtrust.com/support/',
  'https://aifreedomtrust.com/accessibility/',
];

const html = UI_ASSETS['/'].body;

test('the app footer links to all four legal and support pages in every view', () => {
  const nav = html.match(/<nav class="foot-legal" aria-label="Legal and support">([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'footer legal navigation landmark is missing');
  for (const url of REQUIRED) assert.ok(nav[1].includes(`href="${url}"`), `footer is missing ${url}`);
  // Not hidden behind sign-in: the nav must not carry the view-scoped classes.
  assert.doesNotMatch(nav[0], /identity-only|studio-only/);
});

test('sign-up consent points to the privacy policy and terms before an account exists', () => {
  const consent = html.match(/<p class="consent" id="consent">([\s\S]*?)<\/p>/);
  assert.ok(consent, 'consent paragraph is missing');
  assert.ok(consent[1].includes('href="https://aifreedomtrust.com/privacy/"'));
  assert.ok(consent[1].includes('href="https://aifreedomtrust.com/terms/"'));
});

test('legal links use canonical HTTPS URLs on the Federation apex', () => {
  const hrefs = [...html.matchAll(/href="(https:\/\/[^"]*\/(privacy|terms|support|accessibility)\/)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 4);
  for (const h of hrefs) assert.ok(REQUIRED.includes(h), `non-canonical legal URL ${h}`);
});


test('registration does not promise deletion of mail-provider recipient information', () => {
  const consent = html.match(/<p class="consent" id="consent">([\s\S]*?)<\/p>/);
  assert.ok(consent, 'consent paragraph is missing');
  assert.match(consent[1], /may retain confirmed recipient information after account deletion/);
  assert.match(consent[1], /does not guarantee removal from the mail provider/);
  assert.doesNotMatch(consent[1], /until you delete your account/);
});
