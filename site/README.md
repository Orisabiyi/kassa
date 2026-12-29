
# Kassa docs site

The documentation site for `@kassajs/core`. It is a React app with its own package and lockfile,
so it does not affect the SDK build, tests or the published package.

```bash
pnpm install
pnpm dev         # http://localhost:5173/kassa/
pnpm typecheck
pnpm build       # static site in dist/
pnpm preview     # serve the built site
```

## Content

Every page is markdown or MDX in `docs/`. The folder order and the numeric prefixes set the sidebar
order, and each file's frontmatter `title` is the sidebar label. Add a page, run the build, and the
sidebar, search and markdown copies update by themselves.

The Contributing page is generated from the repository root `CONTRIBUTING.md`.

## Build output

- `dist/<route>/index.html` is prerendered for every route, with its own title and description.
- `dist/404.html` is the fallback for unknown paths.
- `dist/md/<route>.md` is the plain markdown copy behind each page's "Copy as markdown" button.
- `dist/llms.txt` indexes every page for AI tools.
- `dist/search-index.json` powers the search box.

## Deployment

`.github/workflows/docs.yml` builds this folder on pull requests that touch `site/`, and deploys it
to GitHub Pages on `main`. Set the repository's Pages source to "GitHub Actions" once.

Environment variables the workflow sets:

| Variable | Meaning |
| --- | --- |
| `DOCS_BASE` | The Pages base path, e.g. `/kassa/`. Defaults to `/kassa/` locally. |
| `SITE_URL` | The Pages origin, used in `llms.txt` and canonical links. |
| `VITE_GITHUB_REPO` | The repository used by the "Edit this page" links. |

To serve the site from a custom domain, keep `DOCS_BASE` at `/` and add the domain in the Pages
settings. To build locally as if it were at the root, run `DOCS_BASE=/ pnpm build`.
