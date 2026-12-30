import fs from 'fs';
import path from 'path';

const root = path.join(__dirname, '..', '..');
const migration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261230090000_repair_changelogs_and_charity_stats.sql'
  ),
  'utf8'
);
const changelogService = fs.readFileSync(
  path.join(root, 'lib/changelogService.ts'),
  'utf8'
);
const qrCodeService = fs.readFileSync(
  path.join(root, 'lib/qrCodeService.ts'),
  'utf8'
);

describe('changelogs + charity_stats code-vs-live contract', () => {
  it('adds every changelogs column changelogService uses', () => {
    for (const col of [
      'description',
      'release_notes',
      'features',
      'bug_fixes',
      'known_issues',
      'release_date',
      'released_by',
      'platform',
      'is_critical',
      'created_at',
    ]) {
      expect(changelogService).toContain(col);
      expect(migration).toContain(`add column if not exists ${col}`);
    }
  });

  it('creates the charity_stats view qrCodeService reads, authenticated only', () => {
    expect(qrCodeService).toContain(".from('charity_stats')");
    expect(migration).toContain('create or replace view public.charity_stats');
    expect(migration).toContain('total_charity_points');
    expect(migration).toContain(
      'grant select on public.charity_stats to authenticated'
    );
    expect(migration).toContain(
      'revoke all on public.charity_stats from public, anon'
    );
  });
});
