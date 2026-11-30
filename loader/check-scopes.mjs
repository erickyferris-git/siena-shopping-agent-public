// Run before every `shopify app deploy`: a released version's scope list replaces the old one.
// Fails if shopify.app.toml would grant fewer scopes than the live install has (write_x implies read_x).
// Usage: node --env-file=.env loader/check-scopes.mjs
import { readFileSync } from 'node:fs';
import { gql } from './shopify.mjs';

const toml = readFileSync('shopify.app.toml', 'utf8');
const line = toml.match(/^\s*scopes\s*=\s*"([^"]*)"/m);
if (!line) throw new Error('No scopes line in shopify.app.toml');
const declared = line[1].split(',').map((s) => s.trim()).filter(Boolean);
const granted = new Set(declared.flatMap((s) => (s.startsWith('write_') ? [s, s.replace(/^write_/, 'read_')] : [s])));

const live = (await gql('{ currentAppInstallation { accessScopes { handle } } }')).currentAppInstallation.accessScopes.map((s) => s.handle);
const missing = live.filter((s) => !granted.has(s));
const added = [...granted].filter((s) => !live.includes(s));

console.log(`toml: ${declared.length} declared, ${granted.size} granted. live: ${live.length}.`);
if (added.length) console.log(`New in toml (merchant must approve): ${added.join(', ')}`);
if (missing.length) {
  console.error(`MISSING from toml, a deploy would drop them: ${missing.join(', ')}`);
  process.exit(1);
}
console.log('OK: every live scope is kept.');
