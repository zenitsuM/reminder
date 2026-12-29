// Netlify build step. When SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are set in the
// site's environment variables, this writes js/config.js from them. Otherwise the
// committed js/config.js is kept. It refuses to run with a secret or service-role key.

import { writeFileSync } from 'node:fs';

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();

if (!url || !key) {
  console.log('SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not set. Keeping js/config.js as committed.');
  process.exit(0);
}

if (!/^https:\/\//.test(url)) {
  console.error('SUPABASE_URL must start with https://');
  process.exit(1);
}

if (key.startsWith('sb_secret_') || isServiceRoleJwt(key)) {
  console.error('Refusing to build: the key looks like a secret or service_role key. Use the publishable key only.');
  process.exit(1);
}

writeFileSync(
  'js/config.js',
  '// Generated at build time from Netlify environment variables. Do not edit by hand.\n'
    + `export const SUPABASE_URL = ${JSON.stringify(url)};\n`
    + `export const SUPABASE_PUBLISHABLE_KEY = ${JSON.stringify(key)};\n`,
);
console.log('Wrote js/config.js from environment variables.');

function isServiceRoleJwt(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}
