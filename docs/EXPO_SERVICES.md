# Expo services — SkateQuest

Audited 2026-12-30. Account `@treesus`, Free plan ($0): 15 Android + 15 iOS
cloud builds/mo, OTA updates to 1,000 MAUs, 60 EAS Workflow minutes/mo,
100K Observe events/mo, Hosting 100K requests/mo. Free plan cannot incur
overage charges; usage stops at caps.

## In use
- **EAS Build**: profiles development (dev client), preview (APK, internal),
  production (AAB, store, autoIncrement, remote version source). Channels
  development/preview/production; each profile now also sets the matching
  EAS `environment` so dashboard env vars apply per profile.
- **EAS Update (OTA)**: `expo-updates`, ON_LOAD check, appVersion runtime,
  in-app check/fetch/reload (`lib/otaUpdates.ts`). Publish with
  `eas update --channel <channel> --environment <env>`.
- **EAS Submit**: Android profiles `alpha` and `production` (both currently
  target the Play alpha track; switch `production.track` only when Play
  production access is granted).
- **Observe**: `expo-observe` wrapped at root with `markInteractive`.
- **Notifications**: Expo push tokens + Android channels in
  `lib/notifications.ts` (needs FCM/APNs credentials in EAS for remote push).
- **Hosting**: `deploy:web` script exists; production web currently ships via
  GitHub Pages (skatequest.me). EAS Hosting is the fallback, not primary.
- **Workflows**: `.eas/workflows/ota-preview.yml` (manual only, no push
  trigger, so it cannot burn the 60 free minutes unexpectedly). GitHub
  Actions remains the main CI.
- **Config plugins**: router, image, localization, video, build-properties,
  Mapbox (local), system-ui, camera, location, notifications, web-browser,
  image-picker. Dev client installed for development builds.

## Not set up / deliberate
- **OTA code signing**: not enabled. Enabling requires generating a key pair,
  committing the certificate, storing the private key as a secret, and a new
  native build. Do this before a wide production launch.
- **Store metadata (`store.config.json` / `eas metadata`)**: not used; Play
  listing is managed in Play Console. Add when iOS ships.
- **iOS**: profiles exist, no App Store submit profile/credentials yet
  (needs Apple Developer account).
- **Maestro E2E in Workflows / Simulators**: paid/not on Free; local emulator
  smoke in GitHub Actions covers this.
- **Fingerprint runtime version**: appVersion policy is intentional; bump
  `version` for native changes before publishing OTA.

## Rules
- Never trigger cloud builds on every push; use `.eas-trigger/*` or manual
  dispatch. Local signed preview APK on GitHub runners is the default.
- OTA only for JS/asset changes compatible with the shipped runtime.
