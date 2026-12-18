// Writes store-ready zips to release/: one for Chrome (and Edge) and one for Firefox.
// dist/ keeps a manifest both browsers can load unpacked. The Chrome zip drops the Firefox-only keys,
// which Chrome would otherwise list as warnings; the Firefox zip is dist/ as it is.
// Usage: npm run package (after npm run build)
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dist = resolve('dist');
const out = resolve('release');
const base = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));

const variants = {
  chrome(m) {
    m.background = { service_worker: m.background.service_worker };
    delete m.browser_specific_settings;
    return m;
  },
  firefox(m) {
    return m; // the same manifest as dist/, so a rebuild from source matches the signed package
  },
};

await mkdir(out, { recursive: true });
for (const [name, adapt] of Object.entries(variants)) {
  const stage = await mkdtemp(join(tmpdir(), `aica-${name}-`));
  await cp(dist, stage, { recursive: true });
  await writeFile(join(stage, 'manifest.json'), JSON.stringify(adapt(structuredClone(base)), null, 2) + '\n');
  const zip = join(out, `ai-content-alert-${base.version}-${name}.zip`);
  await rm(zip, { force: true });
  execFileSync('zip', ['-qrX', zip, '.'], { cwd: stage });
  await rm(stage, { recursive: true, force: true });
  console.log(`wrote ${zip}`);
}
