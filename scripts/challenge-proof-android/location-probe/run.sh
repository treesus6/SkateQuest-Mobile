#!/usr/bin/env bash
# No SkateQuest rebuild, no production secrets, backend or paid EAS.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E=/tmp/skq-location-probe-evidence
mkdir -p "$E"
PKG=com.skatequest.qa.location
SDK="${ANDROID_HOME:?}"
JAR="$SDK/platforms/android-35/android.jar"
TOOLS="$(find "$SDK/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
TMP="$(mktemp -d -t skq-location-probe-XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
snapshot() {
  local phase="$1"
  {
    echo "PHASE $phase"
    adb shell cmd location is-location-enabled --user 0
    adb shell settings get secure location_mode
    adb shell pm path com.google.android.gms || true
    adb shell dumpsys package "$PKG" | grep -E 'ACCESS_(FINE|COARSE)_LOCATION' || true
  } > "$E/$phase-summary.txt" 2>&1
  adb shell dumpsys location > "$E/$phase-location.txt"
  cat "$E/$phase-summary.txt"
}
snapshot initial
mkdir "$TMP/classes" "$TMP/dex"
javac -source 8 -target 8 -encoding UTF-8 -classpath "$JAR" -d "$TMP/classes" "$HERE/ProbeActivity.java"
"$TOOLS/d8" --lib "$JAR" --min-api 26 --output "$TMP/dex" $(find "$TMP/classes" -name '*.class')
"$TOOLS/aapt" package -f -M "$HERE/AndroidManifest.xml" -I "$JAR" -F "$TMP/unsigned.apk"
(cd "$TMP/dex"; zip -q "$TMP/unsigned.apk" classes.dex)
"$TOOLS/zipalign" -f 4 "$TMP/unsigned.apk" "$TMP/aligned.apk"
keytool -genkeypair -alias ephemeralqa -keyalg RSA -keysize 2048 -validity 7 -dname "CN=Disposable Location Probe" -keystore "$TMP/probe.jks" -storepass qaprobe42 -keypass qaprobe42 -noprompt >/dev/null 2>&1
"$TOOLS/apksigner" sign --ks "$TMP/probe.jks" --ks-pass pass:qaprobe42 --key-pass pass:qaprobe42 --out "$TMP/probe.apk" "$TMP/aligned.apk"
"$TOOLS/apksigner" verify "$TMP/probe.apk"
adb install -t -r "$TMP/probe.apk"
adb shell pm grant "$PKG" android.permission.ACCESS_COARSE_LOCATION
adb shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION
adb shell cmd location set-location-enabled false --user 0
snapshot disabled
adb logcat -c
adb shell am start -W -n "$PKG/.ProbeActivity"
sleep 2
adb logcat -d -s SQGeoProbe:I > "$E/disabled-probe.txt"
grep -q 'STATE enabled=false fine=true coarse=true' "$E/disabled-probe.txt"
adb shell am force-stop "$PKG"
adb shell cmd location set-location-enabled true --user 0
snapshot enabled
adb logcat -c
adb shell am start -W -n "$PKG/.ProbeActivity"
# Wait for real provider request before feeding the emulator console coordinates.
for i in $(seq 1 20); do
  adb logcat -d -s SQGeoProbe:I > "$E/enabled-probe.txt"
  grep -q 'REQUEST provider=gps' "$E/enabled-probe.txt" && break
  sleep 1
done
grep -q 'STATE enabled=true fine=true coarse=true' "$E/enabled-probe.txt"
grep -q 'REQUEST provider=gps' "$E/enabled-probe.txt"
for i in $(seq 1 20); do
  adb emu geo fix -122.67 45.63
  sleep 2
  adb logcat -d -s SQGeoProbe:I > "$E/enabled-probe.txt"
  if python3 - "$E/enabled-probe.txt" <<'PY'
import re,sys
s=open(sys.argv[1]).read()
assert any(abs(float(lat)-45.63)<0.002 and abs(float(lon)+122.67)<0.002 for lat,lon in re.findall(r'FIX provider=gps lat=([-0-9.]+) lon=([-0-9.]+)',s)), 'No expected GPS fix yet'
PY
  then break; fi
done
snapshot after-fix
cat "$E/enabled-probe.txt"
python3 - "$E/enabled-probe.txt" <<'PY'
import re,sys
s=open(sys.argv[1]).read()
assert any(abs(float(lat)-45.63)<0.002 and abs(float(lon)+122.67)<0.002 for lat,lon in re.findall(r'FIX provider=gps lat=([-0-9.]+) lon=([-0-9.]+)',s))
print('PASS actual foreground Android GPS callback at synthetic emulator coordinates; not Expo app proof')
PY
