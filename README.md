# arran4.github.io

Source for [arran4.github.io](https://arran4.github.io/), a Hugo-based project
hub with public software links, technical writing, reference collections and
application landing pages.

The site's frontend is owned by this repository. **There is no Toha theme, NPM
package tree, Bootstrap, Font Awesome, Sass build step or external JavaScript
framework.** Existing page routes are retained.

## Build and preview

Use Hugo **v0.170.1**:

```sh
hugo --minify
hugo server
```

The build produces static HTML and assets in `public/`. Go is used by the public GitHub metadata refresh tooling, not to render the frontend. The GitHub Pages workflow builds PRs without deploying; a successful
build on `main` publishes the static site.

## Content sources

- `data/pages.yaml`: a **manually reviewed snapshot** of public
  GitHub Pages sites, including a separate `/pages/` reference directory.
  Unverified URLs are never invented. Changes require a normal PR.
- `data/apps.yaml`: the eight public app landing pages hosted by this
  website. A public landing page does not imply that the application's source
  repository is public.
- `/repos/` and `/stars/`: public GitHub repository/starred-repository
  indexes. Their generated detail URLs use GitHub's stable IDs when available.
  The existing unauthenticated API builder may be rate-limited; `/repos/`
  falls back to the reviewed Pages inventory, while `/stars/` remains
  available with a clear empty state rather than a 404. The reviewed, durable
  snapshot replacement was [PR #107](https://github.com/arran4/arran4.github.io/pull/107).
- `data/releases.json`: selected public GitHub release metadata from the
  allowlist in `tools/refresh-releases/repos.txt`. The same daily Go snapshot
  job refreshes this cache, retains prior entries on API failures, and includes
  it in the existing verified direct-to-main snapshot commit. No release metadata changes means
  no timestamp-only churn.
- `data/articles.yaml`: reviewed, already published technical writing.
  Native Introducing / Getting started / What's new articles require editorial
  approval; drafts do not appear in the deployed site.
- `data/home.yaml`: optional support destinations, disabled by default.
  Use `?preview-support=1` to review the panel.

## First-party layouts

- `layouts/home.html`, `layouts/baseof.home.html`,
  `static/css/workbench.css`: custom homepage.
- `layouts/_default/`, `layouts/repos/`, `layouts/stars/`,
  `layouts/*-tags/`, `layouts/pages/`, and
  `layouts/partials/catalogue/`: all other shared views and public
  repository details, with local styles in `static/css/site-pages.css`.
- `layouts/<app>/single.html` and `static/<app>/style.css`:
  existing standalone application pages and their privacy URLs.
- `layouts/index.rss.xml`: owned-site RSS, without obsolete sample
  GoHugo.org news items.

The site does not fetch fonts, stylesheets or scripts from a third-party UI
framework at runtime. Normal external links to GitHub, project documentation
and other public destinations remain.

## GitHub metadata and verification

The metadata pipeline runs daily at 00:05 UTC or manually on main with
`refresh=true`. It runs `go run ./cmd/refresh-github-snapshots`, validates
public repository and starred records, and paces API requests. Changed data
is passed as an artifact to the Hugo build. Only after a successful build
and verification does the persist job commit generated snapshots directly
to main using a normal non-force push; deployment follows in the same run.
No changes means no commit or rebuild. A failed retrieval, build or push
prevents deployment. Manual `refresh=false` rebuilds committed data.

Only the refresh job receives the API token for read-only requests. Only
the persist job needs contents write permission; Pages deployment alone
needs pages/id-token write permission. No automated PR creation/approval,
workflow dispatch permission or PAT is needed. Once both initial complete
snapshots are committed, builds use local metadata; until then the
transitional API fallback remains (issue #108).

After building, run `bash scripts/verify-workbench.sh`. It verifies generated
pages, public catalogue completeness when snapshots exist, local CSS,
app/privacy routes, RSS and the absence of external theme build dependencies.
Only one full Hugo render is required.

## License

This content is licensed under the [Creative Commons Attribution 4.0
International License](LICENSE).

## Repository and Stars browsing

Owned repositories default to active, non-forked projects; rank by stars + forks, then latest published stable release, then name. The catalogue filters all rendered entries in the browser by primary language, topic and text with shareable query parameters and local pagination. Repository detail URLs remain stable; generated repository/topic taxonomy routes are retired. The Go metadata refresh batches public owned repository release lookups via the existing GitHub token; unavailable data is left unknown or retains the previous verified value. The ten homepage release records also provide initial known releases. Stars topics are distinct from GitHub named Stars lists (see issue #122). No visitor-side GitHub API calls or added frontend dependencies.

### Named public Stars lists

The same Go refresher queries GitHub's documented GraphQL User.lists/UserList API using the existing workflow token. List metadata and public membership are stored in `data/github/star_lists.json`. Only lists explicitly confirmed public and members intersecting the validated public starred repository snapshot are included. Private list memberships are never requested, visibility is rechecked, and GraphQL errors are not logged verbatim. Pagination and optional refresh time are bounded. If public visibility or complete membership cannot be verified, the named-list snapshot becomes unavailable (empty) rather than republishing stale list membership; the existing repository/starred data refresh is unaffected. Prior publicly committed versions remain in Git history. The Stars page provides a separate shareable list filter, combinable with language, topics and search; no additional pages are generated. If the workflow token cannot access lists, the page links to the public GitHub Stars view. A reviewed manual mapping is a possible follow-up only if automatic access proves unavailable. No additional token or workflow is needed.

### Catalogue queries

Repositories and Stars are two views of the same deduplicated public catalogue. Their default queries select owned or starred projects respectively, excluding archived and forked repositories. Remove an exclusion condition to include those projects, or use Options. The Add filter picker includes topics, primary languages, verified public Stars lists, ownership, starred status, archive/fork status and release availability. Unknown release metadata is not treated as a confirmed absence of a release.

Type ordinary keywords or start the search with `=` to edit the query directly, for example `=AND(label("owned"), NOT(label("archived")), OR(language("Go"), language("Rust")))`. Visual edits update the text; invalid/incomplete expressions keep the previous valid results. Plain text uses the route preset. The full query is shareable in the URL; older filter links still work. Nested same-operator groups merge unless disabled or negated. Condition menus use the same picker with extra actions at the top; drop one condition onto another to choose Group with OR or Group with AND; drop onto a group to choose Add to group or create the opposite operator above. Ctrl-drag copies instead of moving. Cancel the drop menu to leave the query unchanged. The keyboard/touch Move / group action offers the same choices. Counts cover all eligible repositories, not only the current page. The Per page selector offers 12, 24, 48 (default), 96, 192, 500 or All, and the choice is saved in the shared URL. Changing the size returns to page one without changing the query or sort order. Only the current page is mounted (all matching cards when All is selected), and CSS handles offscreen presentation; JavaScript evaluates queries and pagination. No new frontend dependencies or generated taxonomy pages.
