#!/bin/sh
# All tests of the live payment at the same time, about half a minute.   sh live/run-tests.sh
cd "$(dirname "$0")" || exit 1; D=$(mktemp -d); B=0
for t in "one press" "killed" "a refund" "1Click dead" "1Click silent" "every cost" "reserve covers" "gas budget" "somebody" "nodes that" "doors"; do node test.mjs "$t" > "$D/$t" 2>/dev/null & done; wait
for f in "$D"/*; do grep -q '^PASS' "$f" && ! grep -q '^FAIL' "$f" || B=1; cat "$f"; done; rm -r "$D"; exit $B
