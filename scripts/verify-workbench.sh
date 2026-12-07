#!/usr/bin/env bash
set -euo pipefail

# Validate output rather than merely checking that Hugo returned zero.
for page in public/index.html public/pages/index.html public/404.html public/repos/index.html; do
  test -s "$page" || { echo "Missing generated output: $page" >&2; exit 1; }
done

# Preserve the generated sitemap after removing the legacy theme.
test -s public/sitemap.xml || { echo "Missing generated sitemap" >&2; exit 1; }
grep -Fq '<urlset' public/sitemap.xml || { echo "Expected XML sitemap missing" >&2; exit 1; }

grep -Eq 'id="?releases"?([[:space:]>])' public/index.html || { echo "Releases-first section missing" >&2; exit 1; }
grep -Eq 'id="?articles"?([[:space:]>])' public/index.html || { echo "Articles section missing" >&2; exit 1; }
grep -Eq 'id="?resources"?([[:space:]>])' public/index.html || { echo "Resource collections missing" >&2; exit 1; }
grep -Eq 'id="?directory"?([[:space:]>])' public/index.html || { echo "Searchable directory missing" >&2; exit 1; }
grep -Fq 'data-catalogue-item' public/index.html || { echo "Public directory cards missing" >&2; exit 1; }
test -s public/css/workbench-v2.css && test -s public/js/home.js || { echo "Local homepage assets missing" >&2; exit 1; }
grep -Fq 'Latest releases' public/index.html || { echo "Release entries missing" >&2; exit 1; }
grep -Fq 'CBZ Viewer' public/index.html || { echo "App directory entry missing" >&2; exit 1; }
grep -Fq 'https://arran4.github.io/gentoo-packages/' public/index.html || { echo "Gentoo Packages directory shortcut missing" >&2; exit 1; }
for app in arrans-movie-night-scheduler aurelies-dinners cbz-viewer cook-times gizmo-card-creator lojban-messenger-dictionary protein-calculator rpg-gym-stats; do
  test -s "public/$app/index.html" || { echo "Missing public app landing page: $app" >&2; exit 1; }
  grep -Fq "/$app/" public/index.html || { echo "App shortcut missing: $app" >&2; exit 1; }
done
if grep -Eq 'github.com/arran4/(cbz_viewer|cards)(["/]|$)' public/index.html; then
  echo "Homepage must not link to private app source repositories" >&2
  exit 1
fi
test ! -e public/articles/introducing-arran4-github-io/index.html || { echo "Unapproved draft introduction was published" >&2; exit 1; }
grep -Fq 'arran4/md2png' public/index.html || { echo "Cached md2png release link missing" >&2; exit 1; }
grep -Fq 'Awesome Terminal Multiplexers' public/index.html || { echo "Curated resources missing" >&2; exit 1; }
grep -Fq 'https://arran4.github.io/klookup/' public/index.html || { echo "Expected direct link missing" >&2; exit 1; }
grep -Fq 'Public GitHub Pages sites' public/pages/index.html || { echo "Reference directory was not rendered" >&2; exit 1; }
grep -Fq 'That page isn' public/404.html || { echo "Recovery 404 page was not rendered" >&2; exit 1; }
grep -Rq 'Published site' public/repos/ || { echo "Repository cards have no published-site shortcuts" >&2; exit 1; }

if grep -Fq 'href="/pages/"' public/index.html; then
  echo "The reference-only /pages/ directory should not be in the homepage navigation" >&2
  exit 1
fi
if grep -R 'GITHUB_TOKEN' content/ >/dev/null; then
  echo "A content generator still references GITHUB_TOKEN" >&2
  exit 1
fi
# The refresh job intentionally authenticates its metadata requests.
# Reject credentials only in the Hugo *build* job, never in the refresh job.
build_job=$(awk '
  /^  build:$/ { inside = 1; next }
  inside && /^  [[:alnum:]_-]+:$/ { exit }
  inside { print }
' .github/workflows/gh-pages.yml)
test -n "$build_job" || { echo "Pages workflow has no build job" >&2; exit 1; }
if printf '%s\n' "$build_job" | grep -Eq 'secrets\.|GH_TOKEN[[:space:]]*:|GITHUB_TOKEN[[:space:]]*:'; then
  echo "Hugo build job must not receive an API credential" >&2
  exit 1
fi

repos=$(grep '^  - repo:' data/pages.yaml | sed -E 's/^[^"]*"([^"]+)".*/\1/')
test -n "$repos" || { echo "Static Pages inventory is empty" >&2; exit 1; }
if test "$(printf '%s\n' "$repos" | sort | uniq -d | wc -l)" -ne 0; then
  echo "Duplicate repository entry in static Pages catalogue" >&2
  exit 1
fi
if printf '%s\n' "$repos" | grep -Ev '^arran4/[A-Za-z0-9_.-]+$'; then
  echo "Pages catalogue contains non-arran4 repository entries" >&2
  exit 1
fi
# Once the complete snapshots are bootstrapped, ensure Hugo generated the
# complete repository/starred catalogues, not only the curated Pages subset.
if test -s data/github/repositories.json && test -s data/github/starred.json; then
  expected_repos=$(jq -e 'if type == "array" and length > 0 then length else error("invalid repositories snapshot") end' data/github/repositories.json)
  expected_stars=$(jq -e 'if type == "array" and length > 0 then length else error("invalid starred snapshot") end' data/github/starred.json)
  actual_repos=$(find public/repos -mindepth 2 -type f -name index.html | wc -l)
  actual_stars=$(find public/stars -mindepth 2 -type f -name index.html | wc -l)
  if test "$actual_repos" -lt "$expected_repos"; then
    echo "Only $actual_repos/$expected_repos repository pages rendered" >&2
    exit 1
  fi
  if test "$actual_stars" -lt "$expected_stars"; then
    echo "Only $actual_stars/$expected_stars starred pages rendered" >&2
    exit 1
  fi
  echo "Complete offline GitHub catalogues rendered from validated snapshots."
else
  # Before bootstrap, the already completed Hugo build is sufficient.
  # Do not rerun all ~14,000 pages solely to exercise a temporary fallback.
  grep -Fq 'go-subcommand' public/repos/index.html || {
    echo "Legacy repository catalogue missing reviewed projects" >&2
    exit 1
  }
fi

# These assertions verify the local layouts and absence of the old dependencies
# without running another expensive full Hugo render.
test -s public/css/site-pages.css || { echo "Owned page styles are missing" >&2; exit 1; }
test -s public/stars/index.html || { echo "Starred-repository landing page missing" >&2; exit 1; }
for app in arrans-movie-night-scheduler aurelies-dinners cbz-viewer cook-times gizmo-card-creator lojban-messenger-dictionary protein-calculator rpg-gym-stats; do
  test -s "public/$app/privacy/index.html" || { echo "App privacy URL missing: $app" >&2; exit 1; }
done
test -s public/index.xml || { echo "RSS output missing" >&2; exit 1; }
grep -Fq 'PUBLIC GITHUB' public/repos/index.html || { echo "Local repository template not rendered" >&2; exit 1; }
grep -Fq 'PUBLIC GITHUB' public/stars/index.html || { echo "Local stars template not rendered" >&2; exit 1; }
if grep -Eiq '<(link|script)[^>]*(href|src)=[^ >]*(bootstrap|fontawesome|node_modules|popper|hugo-toha)' public/repos/index.html; then
  echo "Repository browser still has theme dependencies" >&2
  exit 1
fi
test ! -e package.json && test ! -e package-lock.json || { echo "NPM manifests should be removed" >&2; exit 1; }
! grep -Fq 'github.com/hugo-toha/toha' go.mod || { echo "Toha module is still required" >&2; exit 1; }
! grep -Eq '(hugo mod npm|npm install|sass)' .github/workflows/gh-pages.yml || { echo "Theme tools still used by CI" >&2; exit 1; }


echo "Releases-first homepage, local templates, public snapshots, privacy pages and draft exclusion verified."

# Shared header and theme are present on all locally hosted page types.
for page in public/index.html public/repos/index.html public/stars/index.html public/pages/index.html public/404.html public/{arrans-movie-night-scheduler,aurelies-dinners,cbz-viewer,cook-times,gizmo-card-creator,lojban-messenger-dictionary,protein-calculator,rpg-gym-stats}/{index.html,privacy/index.html}; do
  header=$(tr '\n' ' ' < "$page" | sed 's@</header>@</header>\n@g' | grep -oE '<header[^>]*wb-header[^>]*>.*</header>' || true)
  test -n "$header" || { echo "Missing shared header: $page" >&2; head -c 4000 "$page" >&2; echo >&2; exit 1; }
  for target in '/#releases' '/#articles' '/#resources' '/#directory' '/repos/' 'https://arran4.github.io/gentoo-packages/'; do
    printf '%s\n' "$header" | grep -Fq "$target" || { echo "Header missing $target: $page" >&2; exit 1; }
  done
  grep -Fq 'js/theme.js' "$page" || { echo "Theme script missing: $page" >&2; exit 1; }
done

# The entire catalogue is filterable without generated topic taxonomy pages.
for kind in repos stars; do
  grep -Fq 'data-catalogue-filters' "public/$kind/index.html" || { echo "Missing catalogue filters: $kind" >&2; exit 1; }
  grep -Fq 'js/catalogue.js' "public/$kind/index.html" || exit 1
done
test ! -d public/repo-tags && test ! -d public/star-tags || { echo "Obsolete repository topic taxonomies were generated" >&2; exit 1; }

# Both unified catalogues expose the same public named lists.
grep -Eq '<select[^>]*name="?list"?([[:space:]>])' public/stars/index.html || { echo "Missing Stars list filter" >&2; exit 1; }
grep -Eq '<select[^>]*name="?list"?([[:space:]>])' public/repos/index.html || { echo "Unified repository list filter missing" >&2; exit 1; }
jq -e '(.available | type == "boolean") and (.lists | type == "array") and (if .available then true else (.lists | length == 0) end)' data/github/star_lists.json >/dev/null
if test -s data/github/starred.json; then
  jq -e --slurpfile stars data/github/starred.json '($stars[0] | map(select(.private == false) | .node_id)) as $ids | all(.lists[]; all(.repository_ids[]; . as $id | $ids | index($id) != null))' data/github/star_lists.json >/dev/null
fi

# Both catalogues share the Boolean editor and pure engine.
for kind in repos stars; do
  grep -Fq 'data-logic-tree' "public/$kind/index.html" || { echo "Missing Boolean filter tree: $kind" >&2; exit 1; }
  grep -Fq 'data-facet-panels' "public/$kind/index.html" || { echo "Missing live facets: $kind" >&2; exit 1; }
  grep -Fq 'js/catalogue-logic.js' "public/$kind/index.html" || exit 1
done
test -s public/js/catalogue-logic.js

# Search-first compact editor.
for kind in repos stars; do
  grep -Fq 'data-picker-search' "public/$kind/index.html" || exit 1
  grep -Fq 'data-picker-apply' "public/$kind/index.html" || exit 1
  grep -Fq 'data-logic-panel' "public/$kind/index.html" || exit 1
done

# The same deduplicated public dataset is present on both catalogue routes.
python3 - <<'PY'
from html.parser import HTMLParser
class Cards(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = {}
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == 'article' and 'data-repo-card' in d:
            key = d['data-full-name'].lower()
            assert key not in self.rows, 'duplicate catalogue identity: ' + key
            self.rows[key] = (d['data-owned'], d['data-starred'], d['data-star-lists'])
def read(path):
    p = Cards()
    with open(path) as f:
        p.feed(f.read())
    return p.rows
repos, stars = read('public/repos/index.html'), read('public/stars/index.html')
assert repos and repos == stars, 'catalogue routes have different datasets'
assert all(owned == 'true' or starred == 'true' for owned, starred, lists in repos.values())
print('Verified unified public catalogue:', len(repos), 'unique repositories')
PY

# Page-size controls are available on both views, including All.
python3 - <<'PY'
from html.parser import HTMLParser
class Sizes(HTMLParser):
    def __init__(self):
        super().__init__()
        self.inside = False
        self.options = []
        self.selected = []
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == 'select' and 'data-page-size' in d:
            self.inside = True
        elif tag == 'option' and self.inside:
            self.options.append(d['value'])
            if 'selected' in d:
                self.selected.append(d['value'])
    def handle_endtag(self, tag):
        if tag == 'select':
            self.inside = False
for kind in ('repos', 'stars'):
    p = Sizes()
    with open(f'public/{kind}/index.html') as f:
        p.feed(f.read())
    assert p.options == ['12', '24', '48', '96', '192', '500', 'all'], (kind, p.options)
    assert p.selected == ['48'], (kind, p.selected)
PY

# The homepage promotes first-party articles, not imported blog posts.
if grep -Fq "Arran's Technical Blog" public/index.html || grep -Fq '/blog/post/' public/index.html; then
  echo "External blog articles leaked into the homepage" >&2; exit 1
fi
grep -Fq 'Browse Gentoo packages' public/index.html

# Named catalogue shortcuts must express their scope, even when it currently
# matches the default. The homepage no longer needs a duplicate CTA panel.
python3 - <<'PY'
from html.parser import HTMLParser
from urllib.parse import urlsplit, parse_qs

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.href = None
        self.label = []
        self.links = []
    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self.href = dict(attrs).get('href')
            self.label = []
    def handle_data(self, data):
        if self.href is not None:
            self.label.append(data)
    def handle_endtag(self, tag):
        if tag == 'a' and self.href is not None:
            self.links.append((''.join(self.label), self.href))
            self.href = None

expected = {
    'My repositories': '=AND(label(owned) NOT(label(archived)) NOT(label(fork)))',
    'Starred repositories': '=AND(label(starred) NOT(label(archived)))',
    'My Go projects': '=AND(label(owned) NOT(label(archived)) NOT(label(fork)) language(Go))',
    'All active repositories': '=AND(NOT(label(archived)) NOT(label(fork)))',
}
for path in ('public/index.html', 'public/repos/index.html', 'public/stars/index.html'):
    with open(path) as file:
        html = file.read()
    parser = Links()
    parser.feed(html)
    for name, query in expected.items():
        if path == 'public/index.html' and name == 'All active repositories':
            continue
        links = [href for label, href in parser.links if name in label]
        assert links, (path, name, 'missing shortcut')
        assert any(urlsplit(href).path == '/repos/' and parse_qs(urlsplit(href).query).get('q') == [query] for href in links), (path, name, links)
    if path == 'public/index.html':
        assert 'Read the code. Follow the trail.' not in html
PY

# Case studies use the same local page layout and shared navigation.
test -s public/case-studies/index.html
grep -Fq "/case-studies/" public/index.html
grep -Fq "Engineering case studies" public/case-studies/index.html
