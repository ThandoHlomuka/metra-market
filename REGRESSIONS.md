# Regressions — metra-market (Mzansi Marketplace)

| # | Symptom | Real cause | Guard (fails if it returns) |
|---|---------|------------|------------------------------|
| 1 | **Every** Vercel deploy fails instantly: `Header at index 1 has invalid source pattern "/(.*\.(js\|css\|png…))"`. Production sat **128 days** behind master — pushes went to GitHub but never went live. | `vercel.json` headers used a raw-regex `source` pattern. Vercel's current validator only accepts path-to-regexp-style sources and rejects escaped dots inside groups. | `node scripts/check-vercel-config.mjs` → exit 0 required (checks JSON parse, `source` starts with `/`, and the known-bad escaped-dot-in-group shape). Final gate: `vercel --prod` fail-fasts on invalid patterns **before** upload. Fixed 2026-12-21 in `432edf2`. **Never "fix" by deleting the headers** — replace with path-to-regexp style (`/:file.js`). |

## Runbook

```
node scripts/check-vercel-config.mjs        # exit 0 = pass, exit 1 = fail
vercel --prod --yes                          # real gate; validates before upload
```
