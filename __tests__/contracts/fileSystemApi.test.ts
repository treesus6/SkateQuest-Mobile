import fs from 'node:fs';
import path from 'node:path';

// SDK 57: expo-file-system's legacy methods (readAsStringAsync, getInfoAsync,
// createDownloadResumable, ...) throw at runtime when imported from the main
// entry, and the /legacy entry is deprecated. Tree hit "Photo not saved" on
// device from readAsStringAsync. All runtime code must use the new
// File/Directory/Paths API.
const root = path.join(__dirname, '..', '..');
const scanDirs = ['lib', 'screens', 'components', 'app', 'hooks', 'stores'];
const deprecatedCall =
  /\.(readAsStringAsync|writeAsStringAsync|getInfoAsync|createDownloadResumable|getContentUriAsync|deleteAsync|moveAsync|copyAsync|makeDirectoryAsync|readDirectoryAsync|getFreeDiskStorageAsync|getTotalDiskCapacityAsync)\s*\(/;
const legacyImport =
  /from\s+['"]expo-file-system\/legacy['"]|import\(\s*['"]expo-file-system\/legacy['"]\s*\)/;

function sourceFiles(dir: string): string[] {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap(entry => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
  });
}

describe('expo-file-system SDK 57 API contract', () => {
  const files = scanDirs.flatMap(sourceFiles);

  it('scans runtime source files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('no runtime file calls a deprecated legacy file-system method', () => {
    const offenders = files.filter(file =>
      deprecatedCall.test(fs.readFileSync(path.join(root, file), 'utf8'))
    );
    expect(offenders).toEqual([]);
  });

  it('no runtime file imports expo-file-system/legacy', () => {
    const offenders = files.filter(file =>
      legacyImport.test(fs.readFileSync(path.join(root, file), 'utf8'))
    );
    expect(offenders).toEqual([]);
  });
});
