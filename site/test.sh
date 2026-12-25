#!/bin/sh
# All page tests, four quarters at the same time, about 40 seconds. PLAYWRIGHT and CHROME as in site/test.mjs. Prints what fails and the count.
d=$(mktemp -d); trap 'rm -r "${d:?}"' EXIT; cd "$(dirname "$0")/.."
for p in 1 2 3 4; do PART=$p node site/test.mjs "$@" > "$d/$p" 2>&1 & done; wait
grep -h "^FAIL" "$d"/*; n=$(cat "$d"/* | grep -c "^PASS"); f=$(cat "$d"/* | grep -c "^FAIL"); ends=$(cat "$d"/* | grep -c "checks pass"); echo "$n pass, $f fail, $ends of 4 quarters finished"; [ "$ends" = 4 ] || tail -n 5 "$d"/*; [ "$f$ends" = 04 ]
