import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('Expo OTA code signing contract', () => {
  it('configures the committed certificate and metadata', () => {
    const config = read('app.config.js');
    expect(config).toContain("codeSigningCertificate: './certs/certificate.pem'");
    expect(config).toContain("keyid: 'main'");
    expect(config).toContain("alg: 'rsa-v1_5-sha256'");
    // Certificate is embedded natively; runtime must differ from unsigned 1.0.2.
    expect(config).toContain("version: '1.0.3'");
  });

  it('commits a currently valid public certificate', () => {
    const cert = new X509Certificate(read('certs/certificate.pem'));
    expect(cert.subject).toContain('CN=SkateQuest');
    expect(new Date(cert.validFrom).getTime()).toBeLessThanOrEqual(Date.now());
    expect(new Date(cert.validTo).getTime()).toBeGreaterThan(Date.now());
  });

  it('gitignores private keys and keeps none in the repo', () => {
    const gitignore = read('.gitignore');
    expect(gitignore).toContain('private-key.pem');
    const skip = new Set(['node_modules', '.git', 'android', 'ios', 'dist', 'coverage']);
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop() as string;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (/\.(pem|key|js|ts|tsx|json|md|ya?ml)$/.test(entry.name)) {
          expect(fs.readFileSync(full, 'utf8')).not.toContain('BEGIN ' + 'PRIVATE KEY');
          expect(entry.name).not.toBe('private-key.pem');
        }
      }
    }
  });

  it('requires the private key path for production OTA publishing', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['update:production']).toContain('--private-key-path');
    expect(pkg.scripts['update:production']).toContain('EXPO_OTA_PRIVATE_KEY_PATH');
  });
});
