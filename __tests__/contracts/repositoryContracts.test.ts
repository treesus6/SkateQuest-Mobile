import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function listFiles(dir: string): string[] {
  return fs
    .readdirSync(path.join(root, dir), { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .sort();
}

describe('database migration contract', () => {
  const migrations = listFiles('supabase/migrations').filter(name => name.endsWith('.sql'));

  it('uses unique, sortable migration versions', () => {
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations).toEqual([...migrations].sort());
    const versions = migrations.map(name => {
      const match = name.match(/^(\d{3}|\d{8}|\d{14})_.+\.sql$/);
      expect(match).not.toBeNull();
      return match?.[1];
    });
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('keeps every migration non-empty', () => {
    for (const name of migrations) {
      const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', name), 'utf8');
      expect(sql.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Android/web platform parity contract', () => {
  // Web-only modules are intentional: browser location/upload and web-only
  // screens have no native counterpart. Adding one requires updating this list.
  const webOnly = new Set([
    'screens/CheckInScreen.web.tsx',
    'screens/GoProImportScreen.web.tsx',
    'screens/SkateForecastScreen.web.tsx',
    'components/QRGeocacheScanner.web.tsx',
    'lib/mediaUpload.web.ts',
    'lib/verifiedLocation.web.ts',
  ]);

  it.each(['screens', 'components', 'lib'])(
    'pairs every native %s module with a web module',
    dir => {
      const files = listFiles(dir);
      for (const file of files.filter(name => name.includes('.native.'))) {
        expect(files).toContain(file.replace('.native.', '.web.'));
      }
      for (const file of files.filter(name => name.includes('.web.'))) {
        const native = file.replace('.web.', '.native.');
        if (!files.includes(native)) {
          expect(webOnly.has(`${dir}/${file}`)).toBe(true);
        }
      }
    }
  );
});

describe('accessibility contract for critical surfaces', () => {
  it.each([
    'components/BetaNotice.web.tsx',
    'components/BetaNotice.native.tsx',
    'components/PwaInstallGuide.web.tsx',
    'screens/AddSpotScreen.web.tsx',
  ])('%s exposes accessibility roles and labels', file => {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    expect(source).toContain('accessibilityRole');
    expect(source).toContain('accessibilityLabel');
  });
});

describe('GitHub workflow lint contract', () => {
  const workflows = listFiles('.github/workflows').filter(name => /\.ya?ml$/.test(name));

  it('keeps workflows named, triggered, jobbed, tab-free and version-pinned', () => {
    expect(workflows.length).toBeGreaterThan(0);
    for (const name of workflows) {
      const yaml = fs.readFileSync(path.join(root, '.github', 'workflows', name), 'utf8');
      expect(yaml).toMatch(/^name:/m);
      expect(yaml).toMatch(/^on:/m);
      expect(yaml).toMatch(/^jobs:/m);
      expect(yaml).not.toContain('\t');
      for (const match of yaml.matchAll(/^\s*-?\s*uses:\s*(\S+)$/gm)) {
        if (match[1].includes('/')) {
          expect(match[1]).toMatch(/@v\d+(\.\d+){0,2}$/);
        }
      }
    }
  });
});
