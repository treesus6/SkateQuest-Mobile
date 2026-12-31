#!/usr/bin/env bash
# Ephemeral test helper APK; never alter or re-sign SkateQuest.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
sdk="${ANDROID_HOME:?Android SDK unavailable}"
jar="$sdk/platforms/android-35/android.jar"
tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
test -f "$jar"
for x in javac keytool zip adb; do command -v "$x" >/dev/null; done
tmp="$(mktemp -d -t skq-qa-hierarchy-XXXXXX)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/classes" "$tmp/dex"
javac -source 8 -target 8 -encoding UTF-8 -classpath "$jar" -d "$tmp/classes" "$here/Dump.java"
"$tools/d8" --lib "$jar" --min-api 26 --output "$tmp/dex" "$tmp/classes/com/skatequest/qa/hierarchy/Dump.class"
"$tools/aapt" package -f -M "$here/AndroidManifest.xml" -I "$jar" -F "$tmp/unsigned.apk"
(cd "$tmp/dex"; zip -q "$tmp/unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$tmp/unsigned.apk" "$tmp/aligned.apk"
# Isolated disposable helper certificate; never access Expo/Play signing keys.
keytool -genkeypair -alias ephemeralqa -keyalg RSA -keysize 2048 -validity 7 \
  -dname "CN=Ephemeral QA Probe" -keystore "$tmp/probe.jks" \
  -storepass qaprobe42 -keypass qaprobe42 -noprompt >/dev/null 2>&1
"$tools/apksigner" sign --ks "$tmp/probe.jks" --ks-pass pass:qaprobe42 --key-pass pass:qaprobe42 \
  --out "$tmp/probe.apk" "$tmp/aligned.apk"
"$tools/apksigner" verify "$tmp/probe.apk"
"$tools/aapt" dump badging "$tmp/probe.apk" | grep -q "package: name='com.skatequest.qa.hierarchy'"
adb install -t -r "$tmp/probe.apk"
