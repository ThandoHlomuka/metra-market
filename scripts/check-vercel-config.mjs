// Guard for REGRESSIONS.md row 1: an invalid headers[].source pattern in
// vercel.json fails ALL Vercel deploys (production went 128 days stale).
// Vercel only accepts path-to-regexp sources; raw regex like
// "/(.*\\.(js|css))" is rejected before upload.
//
// Run: node scripts/check-vercel-config.mjs [path-to-vercel.json]
// exit 0 = pass, exit 1 = fail.
// Final gate is still `vercel --prod`, which fail-fasts on invalid patterns.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.argv[2] || join(here, '..', 'vercel.json');

let cfg;
try {
  cfg = JSON.parse(readFileSync(target, 'utf8'));
} catch (e) {
  console.error('FAIL: vercel.json is not valid JSON: ' + e.message);
  process.exit(1);
}

const errors = [];
const headers = Array.isArray(cfg.headers) ? cfg.headers : [];
if (cfg.headers !== undefined && !Array.isArray(cfg.headers)) {
  errors.push('headers must be an array');
}
headers.forEach((h, i) => {
  const src = h && h.source;
  if (typeof src !== 'string' || src.length === 0) {
    errors.push(`headers[${i}]: missing string source`);
    return;
  }
  if (!src.startsWith('/')) {
    errors.push(`headers[${i}]: source must start with "/" (got "${src}")`);
  }
  // Known-bad shape: a group containing an escaped dot (backslash + dot).
  // "/(.*\\.(js|css))" was rejected by Vercel's validator; plain "/(.*)"
  // and "/:file.js" are fine.
  if (/\(/.test(src) && /\\./.test(src)) {
    errors.push(
      `headers[${i}]: regex-style escaped dot inside a group is rejected by ` +
        `Vercel (got "${src}") - use path-to-regexp style, e.g. "/:file.js"`
    );
  }
});

if (errors.length) {
  console.error('FAIL: ' + target);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`OK: ${target} - ${headers.length} header rules, sources structurally valid`);
