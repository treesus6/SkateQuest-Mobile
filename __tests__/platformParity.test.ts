import fs from 'node:fs';
import path from 'node:path';

/**
 * Android/native <-> web parity, checked statically (no module is imported,
 * so native-only packages are never loaded by Jest).
 *
 * Complements platformAdapters.test.ts, which covers Map/AddSpot specifics,
 * authStorage session detection, BetaNotice copy, and PWA assets. This file
 * covers the general contract for EVERY platform-split module:
 *
 *  1. Every `.web.*` file has a native counterpart (`.native.*`, or the base
 *     file, which Metro serves to native when no `.native.*` exists), and
 *     every `.native.*` file has a `.web.*` counterpart.
 *  2. Both sides export the same default/named surface, so a shared import
 *     (`import { x } from '../lib/foo'`) resolves on both platforms.
 *     Documented, intentional asymmetries live in ALLOWED_ASYMMETRY below;
 *     any NEW drift fails this suite.
 *  3. `.web.*` files never import native-only packages (the ones the native
 *     counterparts use) and never import a `.native` module explicitly.
 *  4. The base (unsuffixed) file — what TypeScript and Jest resolve — does
 *     not silently point at a different implementation than the one Metro
 *     ships to web/native. Known divergences are pinned in
 *     KNOWN_BASE_DIVERGENCE so fixing one forces an update here.
 *  5. Shared expo-router routes exist and default-export a screen, so the
 *     same route table serves Android and web.
 */

const ROOT = path.join(__dirname, '..');
const SOURCE_DIRS = ['components', 'screens', 'lib'] as const;

/**
 * Intentional export-surface asymmetries, keyed by module path relative to
 * the repo root (no extension). Anything not listed here must match exactly.
 */
const ALLOWED_ASYMMETRY: Record<
  string,
  { webOnly?: string[]; nativeOnly?: string[]; reason: string }
> = {
  'components/PwaInstallGuide': {
    webOnly: ['isGitHubPagesHostname'],
    reason:
      'Pure hostname helper only meaningful on web; imported directly from ' +
      'PwaInstallGuide.web by __tests__/components/PwaInstallGuide.web.test.ts.',
  },
  'lib/googleAuth': {
    nativeOnly: ['exchangeGoogleAuthCallback'],
    reason:
      'Native OAuth deep-link callback exchange; web completes OAuth via URL ' +
      'session detection instead. NOTE: currently has no caller anywhere — ' +
      'dead code or a missing wiring step (see report).',
  },
  'lib/mediaUpload': {
    webOnly: ['WebMediaAsset'],
    reason: 'Web-only asset type returned by the web picker implementation.',
  },
};

/**
 * Base files that do NOT resolve to the implementation Metro ships.
 * TypeScript/Jest see the base file, so these screens typecheck and test
 * against different code than users run. Fix by pointing the base file at
 * the same target as the platform files (and deleting the stale duplicate
 * implementation), then remove the entry — this test will fail until the
 * list is updated, which is the point.
 */
const KNOWN_BASE_DIVERGENCE: string[] = [];

/**
 * Packages the native/base implementations use that must never be imported
 * by a `.web.*` file. Derived from the imports actually present in the
 * `.native.*` and base-as-native files in this repo; web counterparts use
 * browser APIs instead (window.mapboxgl, getBrowserLocation, file inputs).
 * Web-safe packages used by `.web.*` files today (react, react-native,
 * lucide-react-native, expo-constants, expo-router,
 * react-native-safe-area-context) are deliberately not listed.
 */
const NATIVE_ONLY_PACKAGES = [
  '@rnmapbox/maps',
  'react-native-maps',
  '@react-native-async-storage/async-storage',
  'expo-camera',
  'expo-location',
  'expo-image-picker',
  'expo-file-system',
  'expo-web-browser',
  'expo-notifications',
  'expo-haptics',
  'expo-video',
] as const;

type PlatformKind = 'web' | 'native' | 'base';

interface ModuleGroup {
  /** Repo-relative module path without extension, posix separators. */
  key: string;
  web?: string;
  native?: string;
  base?: string;
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function classify(file: string): { key: string; kind: PlatformKind } {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const platform = rel.match(/^(.*)\.(web|native)\.(ts|tsx)$/);
  if (platform) return { key: platform[1], kind: platform[2] as PlatformKind };
  return { key: rel.replace(/\.(ts|tsx)$/, ''), kind: 'base' };
}

function collectGroups(): ModuleGroup[] {
  const groups = new Map<string, ModuleGroup>();
  for (const dir of SOURCE_DIRS) {
    for (const file of walk(path.join(ROOT, dir))) {
      const { key, kind } = classify(file);
      const group = groups.get(key) ?? { key };
      group[kind] = file;
      groups.set(key, group);
    }
  }
  // Only modules that are actually platform-split.
  return [...groups.values()]
    .filter(g => g.web || g.native)
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** Resolve a relative re-export target (`./foo`, `../lib/foo`) to a file. */
function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  return candidates.find(c => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null;
}

/**
 * Statically parse the export surface of a module: 'default' plus every
 * named export (including `export { a as b }`, type/interface exports, and
 * `export * from './x'`, resolved recursively). Regex-based on purpose —
 * importing the modules would load native packages into Jest.
 */
function parseExports(file: string, seen = new Set<string>()): Set<string> {
  const names = new Set<string>();
  if (seen.has(file)) return names;
  seen.add(file);
  const source = fs.readFileSync(file, 'utf8');

  if (/^\s*export\s+default\b/m.test(source)) names.add('default');

  const declaration =
    /^\s*export\s+(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
  for (const match of source.matchAll(declaration)) names.add(match[1]);

  const braceList = /^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm;
  for (const match of source.matchAll(braceList)) {
    for (const raw of match[1].split(',')) {
      const item = raw.trim().replace(/^type\s+/, '');
      if (!item) continue;
      const alias = item.split(/\s+as\s+/);
      names.add((alias[1] ?? alias[0]).trim());
    }
  }

  const starAs = /^\s*export\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(starAs)) names.add(match[1]);

  const star = /^\s*export\s+\*\s+from\s+['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(star)) {
    const target = resolveRelative(file, match[1]);
    if (!target) continue;
    // `export *` does not re-export the default.
    for (const name of parseExports(target, seen)) {
      if (name !== 'default') names.add(name);
    }
  }

  return names;
}

/** All module specifiers a file imports (static, side-effect, require, dynamic). */
function parseImports(file: string): string[] {
  const source = fs.readFileSync(file, 'utf8');
  const specifiers = new Set<string>();
  const patterns = [
    // [^;]*? spans multi-line import lists without crossing statements.
    /^\s*import\s+(?:type\s+)?[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
    /^\s*export\s+(?:type\s+)?[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.add(match[1]);
  }
  return [...specifiers];
}

/** If a file is only re-export statements (a shim), return their targets. */
function shimTargets(file: string): string[] | null {
  const lines = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('//'));
  if (lines.length === 0) return null;
  const targets: string[] = [];
  for (const line of lines) {
    const match = line.match(/^export\s+.*?\sfrom\s+['"]([^'"]+)['"];?$/);
    if (!match) return null;
    targets.push(match[1]);
  }
  return targets;
}

const groups = collectGroups();
const sorted = (values: Iterable<string>) => [...values].sort();

describe('platform-split module inventory', () => {
  it('finds the platform-split modules (sanity: scanner is not empty)', () => {
    // 17 .web files at time of writing across components/screens/lib.
    expect(groups.length).toBeGreaterThanOrEqual(15);
    expect(groups.map(g => g.key)).toEqual(
      expect.arrayContaining([
        'components/BetaNotice',
        'components/PwaInstallGuide',
        'components/SpotMiniMap',
        'lib/authStorage',
        'lib/googleAuth',
        'lib/mapboxSetup',
        'lib/mediaUpload',
        'lib/verifiedLocation',
        'screens/MapScreen',
        'screens/AddSpotScreen',
      ])
    );
  });

  it.each(groups.map(g => [g.key, g] as const))(
    '%s has both a web and a native implementation',
    (_key, group) => {
      // Metro: web prefers .web, native prefers .native and otherwise falls
      // back to the base file. A lone .web with no base/.native would break
      // Android; a lone .native with no .web would ship native code to web.
      expect(group.web).toBeDefined();
      expect(group.native ?? group.base).toBeDefined();
    }
  );
});

describe('web/native export-surface parity', () => {
  it.each(groups.map(g => [g.key, g] as const))(
    '%s exports the same surface on web and native',
    (key, group) => {
      const webExports = parseExports(group.web!);
      const nativeExports = parseExports((group.native ?? group.base)!);
      const allowed = ALLOWED_ASYMMETRY[key];

      const webOnly = sorted([...webExports].filter(n => !nativeExports.has(n)));
      const nativeOnly = sorted([...nativeExports].filter(n => !webExports.has(n)));

      expect({ webOnly, nativeOnly }).toEqual({
        webOnly: sorted(allowed?.webOnly ?? []),
        nativeOnly: sorted(allowed?.nativeOnly ?? []),
      });
      // Every platform module must export something importable.
      expect(webExports.size).toBeGreaterThan(0);
      expect(nativeExports.size).toBeGreaterThan(0);
    }
  );

  it('has no stale ALLOWED_ASYMMETRY entries', () => {
    const keys = new Set(groups.map(g => g.key));
    for (const key of Object.keys(ALLOWED_ASYMMETRY)) {
      expect(keys.has(key)).toBe(true);
    }
  });
});

describe('web files stay free of native-only packages', () => {
  const webFiles = groups.flatMap(g => (g.web ? [g.web] : []));

  it.each(webFiles.map(f => [path.relative(ROOT, f), f] as const))(
    '%s imports no native-only package and no .native module',
    (_rel, file) => {
      const imports = parseImports(file);
      for (const specifier of imports) {
        for (const pkg of NATIVE_ONLY_PACKAGES) {
          expect(
            specifier === pkg || specifier.startsWith(`${pkg}/`)
              ? `${specifier} (native-only: ${pkg})`
              : specifier
          ).toBe(specifier);
        }
        expect(specifier).not.toMatch(/\.native(\.(ts|tsx))?$/);
      }
    }
  );
});

describe('base file resolves to the shipped implementation', () => {
  it('pins the known base-file divergences (fix + update this list together)', () => {
    const divergences: string[] = [];

    for (const group of groups) {
      // Only meaningful when both platform files exist: with no .native
      // file, the base file IS the native implementation by design.
      if (!group.web || !group.native || !group.base) continue;

      const baseTargets = shimTargets(group.base);
      if (!baseTargets) {
        // Base is a full implementation that neither platform runs.
        divergences.push(group.key);
        continue;
      }
      const platformTargets = [group.web, group.native].flatMap(
        f => shimTargets(f) ?? []
      );
      const baseName = path.basename(group.key);
      const pointsAtNative = baseTargets.some(t =>
        t.endsWith(`/${baseName}.native`) || t === `./${baseName}.native`
      );
      const pointsAtPlatformTarget = baseTargets.every(t =>
        platformTargets.includes(t)
      );
      if (!pointsAtNative && !pointsAtPlatformTarget) {
        divergences.push(group.key);
      }
    }

    expect(sorted(divergences)).toEqual(sorted(KNOWN_BASE_DIVERGENCE));
  });
});

describe('shared routes', () => {
  const routeFiles = walk(path.join(ROOT, 'app')).filter(
    // +html.tsx is the web-only HTML shell by expo-router design.
    f => path.basename(f) !== '+html.tsx'
  );

  it('finds the shared route table (sanity)', () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(60);
  });

  it.each(routeFiles.map(f => [path.relative(ROOT, f), f] as const))(
    'route %s default-exports a screen (same route on Android and web)',
    (_rel, file) => {
      expect(parseExports(file).has('default')).toBe(true);
    }
  );

  // Platform-split screens must be reachable through a shared route, and
  // the route must import the unsuffixed module so Metro can pick the
  // platform implementation.
  const PLATFORM_SCREEN_ROUTES: Array<[string, string]> = [
    ['app/(tabs)/map.tsx', 'screens/MapScreen'],
    ['app/(tabs)/quests.tsx', 'screens/DailyQuestsScreen'],
    ['app/(screens)/add-spot.tsx', 'screens/AddSpotScreen'],
    ['app/(screens)/check-in.tsx', 'screens/CheckInScreen'],
    ['app/(screens)/daily-quests.tsx', 'screens/DailyQuestsScreen'],
    ['app/(screens)/gopro-import.tsx', 'screens/GoProImportScreen'],
    ['app/(screens)/skate-forecast.tsx', 'screens/SkateForecastScreen'],
    ['app/(screens)/skate-tv.tsx', 'screens/SkateTVScreen'],
    ['app/(screens)/spot-of-the-day.tsx', 'screens/SpotOfTheDayScreen'],
  ];

  it.each(PLATFORM_SCREEN_ROUTES)(
    'route %s exists and imports the shared %s module',
    (route, screenModule) => {
      const routeFile = path.join(ROOT, route);
      expect(fs.existsSync(routeFile)).toBe(true);
      const imports = parseImports(routeFile);
      expect(
        imports.some(spec => spec.endsWith(screenModule))
      ).toBe(true);
      // ...and never a platform-suffixed variant directly.
      expect(imports.some(spec => /\.(web|native)$/.test(spec))).toBe(false);
    }
  );

  it.each([
    'app/(auth)/login.tsx',
    'app/(auth)/signup.tsx',
    'app/(auth)/forgot-password.tsx',
    'app/(auth)/reset-password.tsx',
    'app/(auth)/callback.tsx',
    'app/auth/callback.tsx',
    'app/(tabs)/index.tsx',
    'app/(tabs)/crew.tsx',
    'app/(tabs)/profile.tsx',
  ])('shared route %s exists', route => {
    expect(fs.existsSync(path.join(ROOT, route))).toBe(true);
  });
});
