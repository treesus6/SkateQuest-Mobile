# Expo OTA code signing — SkateQuest

Status: certificate generated 2026-12-30, CN `SkateQuest`, key id `main`,
algorithm `rsa-v1_5-sha256`, valid until 2036-12-30. Public certificate:
`certs/certificate.pem` (committed; safe to share). SHA-256 fingerprint:
`E6:A4:B1:73:C2:CA:84:F9:1E:6C:01:60:31:8A:B9:4C:76:2D:63:6A:E7:77:60:1F:D2:19:B8:88:69:C1:80:D0`.

## Hard requirements before this protects anyone

1. **Expo plan gate:** Expo Update code signing is only available on the
   Production or Enterprise plan. The account was on Free when this was set
   up, so signed publishing must be verified after upgrading; do not assume
   a signed update was accepted until the publish output/dashboard shows it.
2. **Private key secret:** the private key is NOT in this repo and must never
   be committed, pasted in chat/issues, or printed in logs. Store it only as
   a secret: EAS environment variable (file type, secret visibility, e.g.
   `EXPO_OTA_PRIVATE_KEY`) and/or GitHub Actions secret
   `EXPO_OTA_PRIVATE_KEY_PEM`, plus an offline/password-manager backup.
   Whoever holds it can sign updates every installed app will trust.
3. **New native build + runtime:** the certificate is embedded at build
   time. App version was bumped 1.0.2 -> 1.0.3 (runtimeVersion policy is
   `appVersion`) so signed-runtime builds are isolated from the unsigned
   1.0.2 closed-track build. Ship a new native build; existing 1.0.2
   installs do not gain code-signing verification from an OTA update.
4. **Every OTA publish must be signed** for the 1.0.3+ runtime. Unsigned
   updates will be rejected by those builds. Locally:
   `EXPO_OTA_PRIVATE_KEY_PATH=/path/to/private-key.pem npm run update:production`
   (equivalently `eas update --private-key-path <path> ...`). In CI/EAS
   Workflows, materialize the secret to a temp file (mode 600), pass
   `--private-key-path` / `private_key_path`, and delete it after publish.
   Signing happens locally/in the job; the private key is not uploaded to
   Expo, only the signature is.

## Verify

- Publish a signed preview update, install the 1.0.3 native build, confirm
  the update applies; publish/serve an unsigned or wrongly signed update to
  a test channel and confirm the client rejects it.
- Contract test: `__tests__/contracts/otaCodeSigning.test.ts` checks config,
  certificate validity, gitignore rules, and that no private key is in-repo.

## Rotation / compromise / expiry

Rotate well before 2036-12-30, on suspected compromise, or periodically:
back up old key+cert, generate a new pair with a new `keyid`, replace
`certs/certificate.pem` + `updates.codeSigningMetadata.keyid`, bump app
version/runtime, ship a new native build, replace the EAS/GitHub secrets,
then publish only with the new key. Old-runtime builds keep trusting the old
certificate until they upgrade, so a compromised key means forcing a store
update and stopping OTA to the old runtime. Removing signing is the same
process with the metadata removed and a new runtime — do not do it silently.
