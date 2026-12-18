#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bundle_root="$repo_root/apps/desktop/src-tauri/target/release/bundle"
app_path=''
for candidate in "$bundle_root"/macos/*.app; do
  if [[ -d "$candidate" ]]; then
    app_path="$candidate"
    break
  fi
done
dmg_path=''
for candidate in "$bundle_root"/dmg/*.dmg; do
  if [[ -f "$candidate" ]]; then
    dmg_path="$candidate"
    break
  fi
done

if [[ -z "$app_path" || -z "$dmg_path" ]]; then
  echo 'Expected both a macOS app bundle and DMG.' >&2
  exit 1
fi
if [[ -z "${APPLE_TEAM_ID:-}" ]]; then
  echo 'APPLE_TEAM_ID is required to verify the production signing identity.' >&2
  exit 1
fi

codesign --verify --deep --strict --verbose=2 "$app_path"
signature_details="$(codesign --display --verbose=4 "$app_path" 2>&1)"
grep -F 'Authority=Developer ID Application:' <<<"$signature_details" >/dev/null
grep -F "TeamIdentifier=$APPLE_TEAM_ID" <<<"$signature_details" >/dev/null
xcrun stapler validate "$app_path"
xcrun stapler validate "$dmg_path"
spctl --assess --type execute --verbose=4 "$app_path"
