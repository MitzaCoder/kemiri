#!/usr/bin/env bash
# Run after sign-release.sh, at the exact approved source commit. No signing material enters this bundle.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd -P)
version=${1:?Usage: bundle-release-notices.sh VERSION SIGNING_OUTPUT SOURCE_COMMIT}
out=$(cd "${2:?Signing output required}" && pwd -P)
commit=$(git -C "$root" rev-parse --verify "${3:?Exact source commit required}^{commit}")
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-pilot\.[1-9][0-9]*)?$ ]] || { echo 'Invalid release version' >&2; exit 2; }
[[ -s $out/android-notices/generated/third_party_license_metadata ]] || { echo 'Build release notices first with sign-release.sh' >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/aiki-notices.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
printf 'Temporary notices staging: %s\nSource commit: %s\n' "$work" "$commit"
stage="$work/android-notices-and-source"
mkdir -p "$stage/upstream"
cp -R "$out/android-notices/." "$stage/"
fetch() {
  local url=$1 name=$2 digest=$3
  curl --fail --location --retry 2 --max-time 120 --silent --show-error "$url" -o "$stage/upstream/$name"
  (cd "$stage/upstream" && printf '%s  %s\n' "$digest" "$name" | sha256sum -c -)
}
fetch https://github.com/Rosemoe/sora-editor/archive/ab9f2cb23aeb30ae42f0ad9e32b281c6bdbcbfc9.tar.gz sora-editor-source.tar.gz cb56d7e664ef2bdc68137c6db2ab8410ec47370c981a91e23b501c54b54e1e91
fetch https://repo.maven.apache.org/maven2/io/github/rosemoe/editor/0.24.7/editor-0.24.7-sources.jar editor-0.24.7-sources.jar bed28a8d9bb171fb0f2bdea97e4ab2308628d01a56f8e65f4a0f014619d280a1
fetch https://repo.maven.apache.org/maven2/io/github/rosemoe/language-textmate/0.24.7/language-textmate-0.24.7-sources.jar language-textmate-0.24.7-sources.jar 14a9644e32f4ba6d75dd95348c233e2d3e4696ea5121cc17daee8def62c62e93
# Archive a commit snapshot, not working-copy/untracked files or private ancestors.
git -C "$root" archive --format=tar --prefix=aiki-source/ "$commit" | tar -xf - -C "$stage"
printf '%s\n' "$commit" > "$stage/AIKI-SOURCE-COMMIT.txt"
(cd "$stage/upstream" && sha256sum ./* > ../UPSTREAM-SHA256SUMS)
name="kemiri-$version-android-notices-and-source.tar.gz"
for brand in kemiri aiki; do
  for suffix in "" .sha256; do
    [[ ! -e $out/$brand-$version-android-notices-and-source.tar.gz$suffix ]] || { echo 'Notices archive exists; refusing to overwrite' >&2; exit 1; }
  done
done
tar -czf "$out/$name" -C "$work" android-notices-and-source
bash "$root/apps/android/scripts/release-asset-checksum.sh" "$out/$name"
printf 'Notices/source asset: %s\n' "$out/$name"
