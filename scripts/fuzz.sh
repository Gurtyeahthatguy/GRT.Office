#!/bin/bash
# Runs every fuzzer with its fixed seed and fails if any finds a bug; docs/fuzzing.md says what each covers.
# GRT_CORPUS is the folder of public test documents; RUST_SECONDS is each Rust target's time.
# PARTS names the parts to run, so several can go at once: paper grid slides dates tables binary rust.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
work=${GRT_SCRATCH:-$HOME/.cache/grt-oracle}/fuzz
seed=${SEED:-2026}
files=${FILES:-12}
parts=" ${PARTS:-paper grid slides dates tables binary rust} "
failed=()

wanted() { [[ $parts == *" $1 "* ]]; }

step() {
  local name=$1; shift
  echo "== $name"
  "$@" || failed+=("$name")
}

for m in paper grid slides dates tables; do
  wanted $m || continue
  (cd "$root/modules/grt-$m" && npm run --silent sync-core > /dev/null) || failed+=("sync $m")
done

# The XML formats, one corpus file per process, so a test DOM that keeps every document cannot fill the memory.
module_fuzz() {
  local m=$1 pattern=$2; shift 2
  local dir f
  wanted "$m" || return 0
  for dir in "$@"; do
    [ -d "${GRT_CORPUS:-}/$dir" ] || { echo "skipped $dir: not in GRT_CORPUS"; continue; }
    while IFS= read -r f; do
      step "$m $dir/$f" env SEED="$seed" FILES="$files" ONLY="$f" \
        sh -c 'cd "$1" && npx vitest run --config ../../scripts/fuzz/vitest.config.mjs > "$2" 2>&1 || { tail -40 "$2"; exit 1; }' \
        _ "$root/modules/grt-$m" "$work/last-$m.log"
    done < <(LC_ALL=C ls "$GRT_CORPUS/$dir" | grep -E "\.($pattern)\$" | head -n "$files")
  done
}
# The test DOM keeps the documents of a file's rounds: a large one needs more than Node's usual 2 GB.
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=4096}"
mkdir -p "$work"
module_fuzz paper 'odt|docx' libreoffice/odt libreoffice/docx poi/docx
module_fuzz grid 'ods|xlsx' libreoffice/ods libreoffice/xlsx poi/xlsx
module_fuzz slides 'odp|pptx' libreoffice/odp libreoffice/pptx poi/pptx

# Calendars need no corpus; Base files are made by LibreOffice when it is here.
wanted dates && step dates sh -c 'cd "$1/modules/grt-dates" && SEED="$2" npx vitest run --config ../../scripts/fuzz/vitest.config.mjs' _ "$root" "$seed"
wanted tables && step tables sh -c 'cd "$1/modules/grt-tables" && SEED="$2" npx vitest run --config ../../scripts/fuzz/vitest.config.mjs' _ "$root" "$seed"
wanted binary && step binary env SEED="$seed" FILES="$files" node "$root/scripts/fuzz/binary.mjs"

# The Rust readers under libFuzzer, from the container's test files, each for RUST_SECONDS.
if ! wanted rust; then
  :
elif cargo +nightly fuzz --version > /dev/null 2>&1; then
  for target in zip encryption pdf manifest; do
    mkdir -p "$work/rust-$target"
    step "rust $target" sh -c 'cd "$1/core/grt-container/fuzz" && cargo +nightly fuzz run "$2" "$3" ../tests/fixtures ../tests/fixtures/encrypted -- -seed="$4" -max_total_time="$5" -timeout=10 -rss_limit_mb=2048 > "$3.log" 2>&1 || { tail -40 "$3.log"; exit 1; }' \
      _ "$root" "$target" "$work/rust-$target" "$seed" "${RUST_SECONDS:-60}"
  done
else
  echo "skipped the Rust fuzzers: cargo-fuzz and a nightly toolchain are not here"
fi

if [ ${#failed[@]} -gt 0 ]; then
  printf 'failed: %s\n' "${failed[@]}"
  exit 1
fi
echo "every fuzzer asked for passed, seed $seed"
