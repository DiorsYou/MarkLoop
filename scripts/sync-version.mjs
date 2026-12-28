import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const MANIFEST_REL_PATHS = [
  'package.json',
  'packages/shared/package.json',
  'apps/server/package.json',
  'apps/web/package.json',
  'apps/desktop/package.json',
  'apps/mobile/package.json',
];

function printUsage() {
  console.log(
    [
      'Usage: node scripts/sync-version.mjs [options]',
      '',
      'Options:',
      '  --set <X.Y.Z>             Set strict semver X.Y.Z in root package.json and sync all 6 manifests',
      '  --check                   Verify all 6 workspace package.json versions match root (exits 1 on drift)',
      '  --android-gradle <path>   Patch/check versionName & deterministic versionCode in build.gradle',
      '  -h, --help                Show this help message',
    ].join('\n'),
  );
}

function assertStrictSemver(version, sourceLabel) {
  if (typeof version !== 'string' || !SEMVER_RE.test(version.trim())) {
    throw new Error(
      `Invalid semver "${String(version)}" from ${sourceLabel}. Expected strict X.Y.Z (e.g. 0.2.0).`,
    );
  }
  return version.trim();
}

function computeAndroidVersionCode(semver) {
  const [major, minor, patch] = semver.split('.').map(Number);
  if (minor > 99 || patch > 99) {
    throw new Error(
      `Cannot compute deterministic Android versionCode for ${semver}: minor (${minor}) and patch (${patch}) must be <= 99.`,
    );
  }
  return major * 10000 + minor * 100 + patch;
}

function readManifest(absPath) {
  if (!fs.existsSync(absPath)) {
    throw new Error(`Missing manifest file: ${absPath}`);
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  const parsed = JSON.parse(raw);
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { raw, parsed, eol };
}

function writeManifestVersion(absPath, nextVersion) {
  const { raw, parsed, eol } = readManifest(absPath);
  if (parsed.version === nextVersion) {
    return false;
  }
  parsed.version = nextVersion;
  const indentMatch = raw.match(/\n([ \t]+)"/);
  const indent = indentMatch ? indentMatch[1] : '  ';
  const serialized = `${JSON.stringify(parsed, null, indent).replace(/\n/g, eol)}${eol}`;
  fs.writeFileSync(absPath, serialized, 'utf8');
  return true;
}

function syncOrCheckAndroidGradle(gradleArg, targetVersion, checkOnly) {
  const gradlePath = path.isAbsolute(gradleArg)
    ? gradleArg
    : path.resolve(repoRoot, gradleArg);
  if (!fs.existsSync(gradlePath)) {
    throw new Error(`Android build.gradle not found at: ${gradlePath}`);
  }

  const targetCode = computeAndroidVersionCode(targetVersion);
  const raw = fs.readFileSync(gradlePath, 'utf8');

  const codeRe = /^([ \t]*versionCode(?:\s*=\s*|\s+))(\d+)([ \t]*)$/m;
  const nameRe = /^([ \t]*versionName(?:\s*=\s*|\s+))(["'])([^"']+)\2([ \t]*)$/m;

  const codeMatch = raw.match(codeRe);
  const nameMatch = raw.match(nameRe);
  if (!codeMatch) {
    throw new Error(`Could not locate versionCode in ${gradlePath}`);
  }
  if (!nameMatch) {
    throw new Error(`Could not locate versionName in ${gradlePath}`);
  }

  const currentCode = Number(codeMatch[2]);
  const currentName = nameMatch[3];

  if (checkOnly) {
    const drifts = [];
    if (currentName !== targetVersion) {
      drifts.push(`versionName="${currentName}" (expected "${targetVersion}")`);
    }
    if (currentCode !== targetCode) {
      drifts.push(`versionCode=${currentCode} (expected ${targetCode})`);
    }
    if (drifts.length > 0) {
      console.error(`[version:sync] Drift in ${gradlePath}: ${drifts.join(', ')}`);
      return false;
    }
    console.log(
      `[version:sync] Android Gradle OK: versionName="${targetVersion}", versionCode=${targetCode}`,
    );
    return true;
  }

  let updated = raw.replace(codeRe, `$1${targetCode}$3`);
  updated = updated.replace(nameRe, `$1"${targetVersion}"$4`);
  if (updated !== raw) {
    fs.writeFileSync(gradlePath, updated, 'utf8');
  }
  console.log(
    `[version:sync] Updated ${path.relative(repoRoot, gradlePath)}: versionName="${targetVersion}", versionCode=${targetCode}`,
  );
  return true;
}

function parseArgs(argv) {
  let setVersion = null;
  let checkOnly = false;
  let androidGradlePath = null;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--set') {
      if (!argv[i + 1]) {
        throw new Error('--set requires a strict X.Y.Z semver argument.');
      }
      setVersion = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--set=')) {
      setVersion = arg.slice('--set='.length);
    } else if (arg === '--android-gradle') {
      if (!argv[i + 1]) {
        throw new Error('--android-gradle requires a path argument.');
      }
      androidGradlePath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--android-gradle=')) {
      androidGradlePath = arg.slice('--android-gradle='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (checkOnly && setVersion !== null) {
    throw new Error('Cannot combine --check with --set.');
  }

  return { setVersion, checkOnly, androidGradlePath, help };
}

function main() {
  const { setVersion, checkOnly, androidGradlePath, help } = parseArgs(process.argv.slice(2));
  if (help) {
    printUsage();
    return;
  }

  const rootManifestPath = path.join(repoRoot, 'package.json');
  const rootManifest = readManifest(rootManifestPath);
  const targetVersion =
    setVersion !== null
      ? assertStrictSemver(setVersion, '--set')
      : assertStrictSemver(rootManifest.parsed.version, 'root package.json');

  if (checkOnly) {
    let allMatched = true;
    for (const relPath of MANIFEST_REL_PATHS) {
      const absPath = path.join(repoRoot, relPath);
      const { parsed } = readManifest(absPath);
      if (parsed.version !== targetVersion) {
        console.error(
          `[version:sync] Drift in ${relPath}: found "${parsed.version}", expected "${targetVersion}"`,
        );
        allMatched = false;
      }
    }
    if (androidGradlePath) {
      const gradleOk = syncOrCheckAndroidGradle(androidGradlePath, targetVersion, true);
      if (!gradleOk) allMatched = false;
    }
    if (!allMatched) {
      console.error(
        `[version:sync] Version mismatch detected. Run "npm run version:sync" to align all manifests to ${targetVersion}.`,
      );
      process.exit(1);
    }
    console.log(
      `[version:sync] OK — all ${MANIFEST_REL_PATHS.length} workspace manifests match v${targetVersion}.`,
    );
    return;
  }

  let changedCount = 0;
  for (const relPath of MANIFEST_REL_PATHS) {
    const absPath = path.join(repoRoot, relPath);
    const changed = writeManifestVersion(absPath, targetVersion);
    if (changed) {
      changedCount += 1;
      console.log(`[version:sync] Synced ${relPath} -> ${targetVersion}`);
    }
  }

  if (androidGradlePath) {
    syncOrCheckAndroidGradle(androidGradlePath, targetVersion, false);
  }

  console.log(
    `[version:sync] Version v${targetVersion} synced across ${MANIFEST_REL_PATHS.length} manifests (${changedCount} updated).`,
  );
}

try {
  main();
} catch (err) {
  console.error(`[version:sync] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
