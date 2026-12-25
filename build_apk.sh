#!/usr/bin/env bash
set -Eeuo pipefail

ANDROID_SDK="${ANDROID_SDK:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
BUILD_TOOLS="$ANDROID_SDK/build-tools/36.0.0"
PLATFORM="$ANDROID_SDK/platforms/android-36/android.jar"
PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$PROJECT_DIR/app/src/main"
OUT_DIR="$PROJECT_DIR/dist"
APK_NAME="ViPi-App-v1.0.0.apk"
KEYSTORE="${KEYSTORE:-${HOME}/.android/vipi-release.keystore}"
KEYSTORE_PASS="${KEYSTORE_PASS:-vipiandroid}"
KEY_ALIAS="${KEY_ALIAS:-vipi}"

for tool in "$BUILD_TOOLS/aapt2" "$BUILD_TOOLS/d8" "$BUILD_TOOLS/zipalign" "$BUILD_TOOLS/apksigner"; do
    if [[ ! -x "$tool" ]]; then
        printf 'Required Android build tool is missing or not executable: %s\n' "$tool" >&2
        exit 1
    fi
done
if [[ ! -f "$PLATFORM" ]]; then
    printf 'Android platform jar not found: %s\n' "$PLATFORM" >&2
    exit 1
fi
for tool in javac python3 keytool; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Required command not found on PATH: %s\n' "$tool" >&2
        exit 1
    fi
done

mkdir -p "$OUT_DIR" "$(dirname -- "$KEYSTORE")"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/vipi-apk-build.XXXXXXXX")"
cleanup() {
    if [[ -n "${WORK_DIR:-}" && -d "$WORK_DIR" ]]; then
        find "$WORK_DIR" -type f -exec rm -f -- {} +
        find "$WORK_DIR" -depth -type d -empty -delete
    fi
}
trap cleanup EXIT

RES_COMPILED="$WORK_DIR/compiled-res.zip"
LINKED_RES="$WORK_DIR/linked-res.apk"
JAVA_DIR="$WORK_DIR/generated-java"
CLASSES_DIR="$WORK_DIR/classes"
DEX_DIR="$WORK_DIR/dex"
UNSIGNED_APK="$WORK_DIR/unsigned.apk"
ALIGNED_APK="$WORK_DIR/aligned.apk"
SIGNED_APK="$OUT_DIR/$APK_NAME"
mkdir -p "$JAVA_DIR" "$CLASSES_DIR" "$DEX_DIR"

if [[ ! -f "$APP_DIR/AndroidManifest.xml" ]]; then
    printf 'Android manifest not found: %s\n' "$APP_DIR/AndroidManifest.xml" >&2
    exit 1
fi
if ! find "$APP_DIR/java" -type f -name '*.java' -print -quit 2>/dev/null | grep -q .; then
    printf 'No Java source files found under %s/java\n' "$APP_DIR" >&2
    exit 1
fi

"$BUILD_TOOLS/aapt2" compile --dir "$APP_DIR/res" -o "$RES_COMPILED"
LINK_ARGS=(link -I "$PLATFORM" --manifest "$APP_DIR/AndroidManifest.xml" -o "$LINKED_RES" --java "$JAVA_DIR")
if [[ -d "$APP_DIR/assets" ]]; then
    LINK_ARGS+=( -A "$APP_DIR/assets" )
fi
LINK_ARGS+=( "$RES_COMPILED" )
"$BUILD_TOOLS/aapt2" "${LINK_ARGS[@]}"

mapfile -d '' JAVA_SOURCES < <(find "$APP_DIR/java" "$JAVA_DIR" -type f -name '*.java' -print0)
if (( ${#JAVA_SOURCES[@]} == 0 )); then
    printf 'No Java source files available to compile.\n' >&2
    exit 1
fi
javac --release 11 -classpath "$PLATFORM" -d "$CLASSES_DIR" "${JAVA_SOURCES[@]}"
mapfile -d '' CLASS_FILES < <(find "$CLASSES_DIR" -type f -name '*.class' -print0)
"$BUILD_TOOLS/d8" --lib "$PLATFORM" --min-api 26 --output "$DEX_DIR" "${CLASS_FILES[@]}"

python3 - "$LINKED_RES" "$DEX_DIR/classes.dex" "$UNSIGNED_APK" <<'PY'
import pathlib
import sys
import zipfile

resource_apk, dex_file, output_apk = map(pathlib.Path, sys.argv[1:])
with zipfile.ZipFile(resource_apk, "r") as source, zipfile.ZipFile(output_apk, "w") as target:
    for item in source.infolist():
        if item.filename in {"classes.dex", "META-INF/MANIFEST.MF", "META-INF/CERT.SF", "META-INF/CERT.RSA"}:
            continue
        target.writestr(item, source.read(item.filename))
    target.write(dex_file, "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
PY

if [[ ! -f "$KEYSTORE" ]]; then
    keytool -genkeypair -noprompt \
        -keystore "$KEYSTORE" \
        -storepass "$KEYSTORE_PASS" \
        -keypass "$KEYSTORE_PASS" \
        -alias "$KEY_ALIAS" \
        -keyalg RSA -keysize 2048 -validity 10000 \
        -dname "CN=ViPi Android Release, OU=ViPi, O=ViPi, L=Unknown, ST=Unknown, C=VN"
fi

"$BUILD_TOOLS/zipalign" -f -p 4 "$UNSIGNED_APK" "$ALIGNED_APK"
"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYSTORE_PASS" --key-pass "pass:$KEYSTORE_PASS" --ks-key-alias "$KEY_ALIAS" --out "$SIGNED_APK" "$ALIGNED_APK"
"$BUILD_TOOLS/apksigner" verify --verbose "$SIGNED_APK"
"$BUILD_TOOLS/aapt2" dump badging "$SIGNED_APK"
printf 'Built APK: %s\n' "$SIGNED_APK"
