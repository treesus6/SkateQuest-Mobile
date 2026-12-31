#!/usr/bin/env bash
# Ephemeral runner checkout only, never use this to produce the shipping app.
set -euo pipefail
dir="$(cat /tmp/skq-proof-android-local.pointer)"
[[ "$dir" == /tmp/skq-proof-android-local-* && -d "$dir" ]]
export EXPO_PUBLIC_SUPABASE_URL=http://10.0.2.2:54321
export EXPO_PUBLIC_SUPABASE_ANON_KEY="$(cat "$dir/public-anon-key")"
export EXPO_PUBLIC_ENV=staging
export EXPO_PUBLIC_SENTRY_DSN='' EXPO_PUBLIC_POSTHOG_KEY='' EXPO_PUBLIC_POSTHOG_API_KEY=''
test -n "${EXPO_TOKEN:-}" || { echo 'Existing Expo access not available'; exit 2; }
test -n "${EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN:-}" || { echo 'Existing Mapbox public token unavailable'; exit 2; }
test -n "${MAPBOX_DOWNLOADS_TOKEN:-}" || { echo 'Existing Mapbox download token unavailable'; exit 2; }
export EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN_PREVIEW="$EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN"
export RNMAPBOX_MAPS_DOWNLOAD_TOKEN="$MAPBOX_DOWNLOADS_TOKEN"
mkdir -p "$GRADLE_USER_HOME"
cat > "$GRADLE_USER_HOME/gradle.properties" <<'PROPS'
org.gradle.jvmargs=-Xmx3g -XX:MaxMetaspaceSize=1536m -Dfile.encoding=UTF-8
org.gradle.workers.max=2
kotlin.compiler.execution.strategy=in-process
PROPS
node <<'JS'
const fs=require('node:fs'),a=require('node:assert/strict');
const p='app.config.js', text=fs.readFileSync(p,'utf8');
const changes=[
  ["      enabled: true,","      enabled: false,"],
  ["      'expo-build-properties',","      ['expo-build-properties', { android: { usesCleartextTraffic: true } }],"],
  ["process.env.EXPO_PUBLIC_SENTRY_DSN ?? ''","''"],
  ["process.env.EXPO_PUBLIC_POSTHOG_KEY ?? ''","''"],
  ["process.env.EXPO_PUBLIC_SUPABASE_URL ?? ''",JSON.stringify(process.env.EXPO_PUBLIC_SUPABASE_URL)],
  ["process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? ''",JSON.stringify(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)]
];
let out=text;
for(const [before,after] of changes){
  a(out.split(before).length===2,'QA config marker changed: '+before);
  out=out.replace(before,after);
}
fs.writeFileSync(p,out);
const c=require('./app.config').expo;
a(c.extra.supabaseUrl===process.env.EXPO_PUBLIC_SUPABASE_URL);
a(c.extra.supabaseAnonKey===process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
a(c.updates.enabled===false&&!c.extra.sentryDsn&&!c.extra.posthogKey);
JS
# Local build with existing signer only. Never submit/upload or mint/rotate credentials.
eas build --platform android --profile preview --local --non-interactive --freeze-credentials --output=/tmp/skq-proof-android.apk
unzip -p /tmp/skq-proof-android.apk assets/app.config | node -e '
const a=require("node:assert/strict"), c=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
a(c.extra?.supabaseUrl==="http://10.0.2.2:54321");
a(c.extra?.supabaseAnonKey===process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
a(c.updates?.enabled===false && !c.extra?.sentryDsn && !c.extra?.posthogKey);
console.log("Verified packaged QA backend and disabled updates/telemetry.");
'
TOOLS="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
"$TOOLS/apksigner" verify --verbose --print-certs /tmp/skq-proof-android.apk > /tmp/skq-proof-signer.txt
grep -iq '2fc959ad2a2940ba8b831b3b5250adcf45fb8148f9c83c50c3f84baa3c8a3a0b' /tmp/skq-proof-signer.txt || { echo 'Signer fingerprint mismatch; no native test'; exit 3; }
"$TOOLS/aapt" dump badging /tmp/skq-proof-android.apk > /tmp/skq-proof-badging.txt
grep -m1 '^package:' /tmp/skq-proof-badging.txt > /tmp/skq-proof-package.txt
grep -q "name='com.treesus6.skatequest' versionCode='55' versionName='1.0.2'" /tmp/skq-proof-package.txt
"$TOOLS/aapt" dump xmltree /tmp/skq-proof-android.apk AndroidManifest.xml > /tmp/skq-proof-android-manifest.txt
grep -E 'android:usesCleartextTraffic.*0xffffffff|android:usesCleartextTraffic.*true' /tmp/skq-proof-android-manifest.txt >/dev/null || { echo 'QA cleartext loopback permission not proven'; exit 3; }
sha256sum /tmp/skq-proof-android.apk | cut -d' ' -f1 > /tmp/skq-proof-apk.sha256
# Do not deliver APK or modified config. Runner is disposable.
