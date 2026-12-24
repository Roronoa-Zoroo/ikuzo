#!/usr/bin/env bash
# Usage: ANDROID_KEYSTORE_BASE64=... ANDROID_KEYSTORE_PASSWORD=... sign-apks.sh <debug-keystore> <apk>...
# Signs APKs with Ikuzo's own key, which only the repository's owner has.
#
# Up to v0.1.90 the app was signed with the debug key every React Native project shares. Android
# only installs an update over an app with the same key, or with proof that the old key handed over
# to the new one. That proof (the "lineage") goes into every APK, so nobody has to reinstall.
# Android 7 and 8 don't know such proof and still get the debug key's signature.
set -euo pipefail
OLD_KEYSTORE=$1
shift
# The SHA-256 fingerprint of Ikuzo's certificate. It is public: anyone can check a download with it.
CERTIFICATE=17d900d0fadf5d8afdf4e5f844f5a877439612d84aee960157a5fd715be8f176
# Android 9, the first version that knows about the proof.
FIRST_WITH_PROOF=28

if [ -z "${ANDROID_KEYSTORE_BASE64:-}" ] || [ -z "${ANDROID_KEYSTORE_PASSWORD:-}" ]; then
  echo "::error::The secrets ANDROID_KEYSTORE_BASE64 and ANDROID_KEYSTORE_PASSWORD are missing."
  exit 1
fi

TOOLS=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -name '[0-9]*' ! -name '*-*' | sort -V | tail -n 1)
KEYS=$(mktemp -d)
trap 'rm -rf "$KEYS"' EXIT
printf %s "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$KEYS/ikuzo.jks"
OLD=(--ks "$OLD_KEYSTORE" --ks-key-alias androiddebugkey --ks-pass pass:android)
NEW=(--ks "$KEYS/ikuzo.jks" --ks-key-alias ikuzo --ks-pass env:ANDROID_KEYSTORE_PASSWORD)

# What the old key keeps: an app signed with it may be updated, and the update may take over the
# permission that app declared (AndroidX adds one). It can never replace the new key again.
"$TOOLS/apksigner" rotate --out "$KEYS/lineage" \
  --old-signer "${OLD[@]}" --set-installed-data true --set-shared-uid false --set-permission true \
  --set-rollback false --set-auth false \
  --new-signer "${NEW[@]}"

for APK in "$@"; do
  "$TOOLS/apksigner" sign "${OLD[@]}" --next-signer "${NEW[@]}" --lineage "$KEYS/lineage" \
    --rotation-min-sdk-version "$FIRST_WITH_PROOF" --v4-signing-enabled false "$APK"
  "$TOOLS/apksigner" verify "$APK"
  SIGNED_WITH=$("$TOOLS/apksigner" verify --min-sdk-version "$FIRST_WITH_PROOF" --print-certs "$APK" \
    | sed -n 's/.*certificate SHA-256 digest: //p')
  if [ "$SIGNED_WITH" != "$CERTIFICATE" ]; then
    echo "::error::$APK is not signed with Ikuzo's key, but with: $SIGNED_WITH"
    exit 1
  fi
  # Native code has to start at multiples of 16 KB for newer phones.
  "$TOOLS/zipalign" -c -P 16 4 "$APK"
  echo "$APK is signed with Ikuzo's key ($CERTIFICATE)."
done
