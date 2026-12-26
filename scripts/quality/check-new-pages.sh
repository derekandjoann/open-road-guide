#!/bin/bash
# Search-quality check for new pages. Run it before publishing.
#   scripts/quality/check-new-pages.sh http://localhost:3000 story/slug-one story/slug-two
# It saves the new pages and 60 pages of the same kind from the live site, then
# compares them with each other. A page marked REWORK must not be published.
set -e
base="${1%/}"; shift
kind="${1%%/*}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
curl -s https://openroadguide.com/sitemap.xml | grep -oE "https://openroadguide.com/$kind/[^<]+" | shuf -n 60 --random-source=<(yes) \
  | while read -r u; do curl -s "$u" -o "$work/live__$(echo "${u##*.com/}" | tr '/' '_').html"; done
new=()
for p in "$@"; do f="$work/new__$(echo "$p" | tr '/' '_').html"; curl -sf "$base/$p" -o "$f"; new+=("$f"); done
# The newsletter box and the "Places in this story" list are page furniture, not
# part of the article, so their headings are not judged.
perl -0pi -e 's{<h([23])([^>]*)>((?:(?!</h\1>).)*?(?:One letter a month|Places in this story|Drives in this story)(?:(?!</h\1>).)*?)</h\1>}{<div>$3</div>}gis' "$work"/*.html
data="--data"; [ "$kind" = story ] && data=""
python3 -W ignore "$here/sameness.py" "$work" $data --new "${new[@]}"
