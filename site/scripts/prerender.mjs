// Renders every docs route and the home page to static HTML in dist/.
// GitHub Pages serves those files directly, so deep links work without a server.
// Writes dist/<route>/index.html, a dist/404.html fallback, and leaves the built assets in place.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(siteRoot, "dist");
const templatePath = path.join(dist, "index.html");

if (!fs.existsSync(templatePath)) {
  console.error("dist/index.html is missing. Run the client build first.");
  process.exit(1);
}

const template = fs.readFileSync(templatePath, "utf8");
const docs = JSON.parse(fs.readFileSync(path.join(siteRoot, "public", "search-index.json"), "utf8"));
const meta = JSON.parse(fs.readFileSync(path.join(siteRoot, "src", "generated", "docs.json"), "utf8"));

const SITE_URL = (meta.siteUrl || "https://muizzyranking.github.io").replace(/\/$/, "");
const BASE = (meta.base || "").replace(/\/$/, "");

const { render } = await import(pathToFileURL(path.join(siteRoot, "dist-ssr", "entry-server.js")).href);

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function pageHtml({ route, title, description, body }) {
  const fullTitle = route === "/" ? title : `${title} | Kassa docs`;
  const url = `${SITE_URL}${BASE}${route === "/" ? "/" : route}`;

  return template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(fullTitle)}</title>`)
    .replace(
      /<meta name="description" content="[^"]*" \/>/,
      `<meta name="description" content="${escapeHtml(description)}" />`,
    )
    .replace(
      /<meta property="og:title" content="[^"]*" \/>/,
      `<meta property="og:title" content="${escapeHtml(fullTitle)}" />`,
    )
    .replace(
      /<meta property="og:description" content="[^"]*" \/>/,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
    )
    .replace("</head>", `    <link rel="canonical" href="${escapeHtml(url)}" />\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}

function writeRoute(route, html) {
  const relative = route === "/" ? "" : route.replace(/^\//, "");
  const target = path.join(dist, relative, "index.html");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html);
}

const all = [
  {
    route: "/",
    title: "Kassa: one checkout API for every payment market",
    description:
      "One open TypeScript API for payment gateways in every market. List how customers can pay, open the hosted checkout, and confirm payments safely.",
  },
  ...docs.map((page) => ({
    route: page.route,
    title: page.title,
    description: page.description || `${page.title} in the Kassa documentation.`,
  })),
];

for (const page of all) {
  const body = render(page.route);
  writeRoute(page.route, pageHtml({ ...page, body }));
}

const notFound = template
  .replace(/<title>[\s\S]*?<\/title>/, "<title>Page not found | Kassa docs</title>")
  .replace('<div id="root"></div>', `<div id="root">${render("/404")}</div>`);
fs.writeFileSync(path.join(dist, "404.html"), notFound);

console.log(`Prerendered ${all.length} routes and 404.html.`);
