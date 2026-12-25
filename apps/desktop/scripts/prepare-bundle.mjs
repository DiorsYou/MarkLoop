import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '../..');

const serverEntry = path.join(repoRoot, 'apps', 'server', 'src', 'index.ts');
const serverTsconfig = path.join(repoRoot, 'apps', 'server', 'tsconfig.json');
const extractorSrc = path.join(repoRoot, 'apps', 'server', 'src', 'harness', 'extract_file.py');
const webDistSrc = path.join(repoRoot, 'apps', 'web', 'dist');

const bundleDir = path.join(desktopDir, 'app-bundle');
const serverOutfile = path.join(bundleDir, 'server.mjs');
const extractorDest = path.join(bundleDir, 'extract_file.py');
const webDest = path.join(bundleDir, 'web');
const samplesDest = path.join(bundleDir, 'samples');

function ensureExists(targetPath, hint) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Missing required input: ${targetPath}\n${hint}`);
  }
}

async function main() {
  ensureExists(serverEntry, 'Expected apps/server/src/index.ts to exist.');
  ensureExists(extractorSrc, 'Expected apps/server/src/harness/extract_file.py to exist.');
  ensureExists(
    path.join(webDistSrc, 'index.html'),
    'Build the web frontend first (run "npm run build" in repo root).',
  );

  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.mkdirSync(bundleDir, { recursive: true });

  console.log('[desktop:prepare] Bundling apps/server/src/index.ts -> app-bundle/server.mjs ...');
  await esbuild.build({
    entryPoints: [serverEntry],
    outfile: serverOutfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    tsconfig: serverTsconfig,
    external: ['node:*'],
    sourcemap: false,
    minify: false,
    logLevel: 'info',
    banner: {
      js: [
        "import { createRequire as __markloopBundleCreateRequire } from 'node:module';",
        'const require = __markloopBundleCreateRequire(import.meta.url);',
      ].join('\n'),
    },
  });

  console.log('[desktop:prepare] Copying extract_file.py ...');
  fs.copyFileSync(extractorSrc, extractorDest);

  console.log('[desktop:prepare] Copying apps/web/dist -> app-bundle/web ...');
  fs.cpSync(webDistSrc, webDest, { recursive: true });

  // Keep packaged samples/ clean & empty so fresh installs never bundle local personal files
  fs.mkdirSync(samplesDest, { recursive: true });

  const serverBytes = fs.statSync(serverOutfile).size;
  const webFiles = fs.readdirSync(webDest);
  const sampleFiles = fs.readdirSync(samplesDest);

  const manifest = {
    builtAt: new Date().toISOString(),
    serverBundleBytes: serverBytes,
    webEntries: webFiles,
    sampleFiles,
  };
  fs.writeFileSync(
    path.join(bundleDir, 'bundle-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log(
    `[desktop:prepare] Bundle ready at ${bundleDir} (server.mjs ${(serverBytes / 1024).toFixed(1)} KB, web entries: ${webFiles.length}, samples: ${sampleFiles.length})`,
  );
}

main().catch((err) => {
  console.error('[desktop:prepare] Failed:', err);
  process.exit(1);
});
