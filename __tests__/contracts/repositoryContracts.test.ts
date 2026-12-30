import fs from 'node:fs';
import { createHash } from 'node:crypto';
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

  // These six migrations were recorded under Management API timestamps.
  // Preserve their exact applied bytes and IDs rather than replaying them.
  it('preserves the six verified Dec 30 applied migration identities', () => {
    const applied = [
      [
        '20261230074945_security_tighten_legacy_policies.sql',
        'f1e90d64a191abde54b88faa42b17007da2ca798489ff5acfa02b08699783623',
      ],
      [
        '20261230083310_create_missing_moderation_seasonal_crew_objects.sql',
        'b4d608486edf0acaba2f14062f989f16ab1092f74b88535bef52dbf1d020edb9',
      ],
      [
        '20261230083536_repair_changelogs_and_charity_stats.sql',
        '35dc95f0ec1754a8a7d160b80baf8d4a57e30b3aed39375e03e5fdc0bbba4936',
      ],
      [
        '20261230093239_tighten_blocked_users_reported_content_rls.sql',
        '91169682db214c8372de97ea1f01f191ffefbe8fbbcf58bcf51f6063d6a5a7fc',
      ],
      [
        '20261230093554_challenge_identity_auth_fk.sql',
        '8d7472a9fba05b5887fd08df8867756664c0b91abcd3ad868b5bc3a48afc5593',
      ],
      [
        '20261230114247_verified_session_achievement_awards.sql',
        '2a1eaacc5ce0a815edad9d684cea3a30b30bb03d9a6ab8ac11039b9b90d466d7',
      ],
    ];
    const supersededNames = [
      '20261229231900_security_tighten_legacy_policies.sql',
      '20261230010000_create_missing_moderation_seasonal_crew_objects.sql',
      '20261230090000_repair_changelogs_and_charity_stats.sql',
      '20261230120000_tighten_blocked_users_reported_content_rls.sql',
      '20261230090000_challenge_identity_auth_fk.sql',
      '20261230090100_challenge_identity_auth_fk.sql',
      '20261225001906_verified_session_achievement_awards.sql',
    ];
    for (const [name, digest] of applied) {
      expect(migrations).toContain(name);
      const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', name));
      expect(createHash('sha256').update(sql).digest('hex')).toBe(digest);
    }
    for (const name of supersededNames) expect(migrations).not.toContain(name);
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
