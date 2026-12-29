// Builds the documentation index from site/docs.
// Writes:
//   src/generated/docs.json       the sidebar tree, page metadata, headings and search text
//   public/md/**/*.md             plain markdown copies, one per page
//   public/llms.txt               an index of the docs for AI tools
//   public/search-index.json      the client-side search data
//
// Run by `pnpm dev` and `pnpm build`. It reads site/docs only, never the SDK source.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import GithubSlugger from "github-slugger";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = path.join(siteRoot, "docs");
const generatedDir = path.join(siteRoot, "src", "generated");
const publicDir = path.join(siteRoot, "public");
const mdDir = path.join(publicDir, "md");

const SITE_URL = (process.env.SITE_URL || "https://muizzyranking.github.io").replace(/\/$/, "");
const BASE = `/${(process.env.DOCS_BASE || "/kassa/").replace(/^\/+|\/+$/g, "")}`;
const BASE_PATH = BASE === "/" ? "" : BASE;
const REPO_URL = (process.env.VITE_GITHUB_REPO || "Orisabiyi/kassa").trim();

const PREFIX = /^(\d+)[_-]/;

function splitName(name) {
  const match = PREFIX.exec(name);
  return {
    order: match ? Number(match[1]) : 999,
    slug: name.replace(PREFIX, ""),
  };
}

const ACRONYMS = new Set(["api", "ussd", "qr", "url", "id", "ids", "sdk", "json", "http", "https", "mcp", "ai"]);

function humanize(slug) {
  return slug
    .split(/[-_]+/)
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

/** Markdown for display and search, without fenced code, JSX, images or frontmatter. */
function plainText(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^import\s.+$/gm, " ")
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/[*_~>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function headingsOf(markdown) {
  const slugger = new GithubSlugger();
  const headings = [];
  let inFence = false;

  for (const line of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = /^(#{2,3})\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;

    const text = match[2]
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_]/g, "")
      .trim();

    headings.push({ level: match[1].length, text, id: slugger.slug(text) });
  }

  return headings;
}

function readPage(file) {
  const raw = fs.readFileSync(file, "utf8");
  const { data, content } = matter(raw);
  const relative = path.relative(docsDir, file).split(path.sep);
  const fileName = relative.pop();
  const dirs = relative.map(splitName);
  const base = splitName(fileName.replace(/\.mdx?$/, ""));

  const isIndex = base.slug === "index";
  const route = ["", "docs", ...dirs.map((d) => d.slug), ...(isIndex ? [] : [base.slug])]
    .filter(Boolean)
    .join("/")
    .replace(/^/, "/");

  const dirOrder = dirs.length ? dirs[dirs.length - 1].order : 999;
  const order = base.order !== 999 ? base.order : typeof data.order === "number" ? data.order : dirOrder;

  return {
    route,
    title: typeof data.title === "string" ? data.title : "",
    description: typeof data.description === "string" ? data.description : "",
    section: dirs.length ? humanize(dirs[0].slug) : "Overview",
    file: path.relative(siteRoot, file).split(path.sep).join("/"),
    source: content,
    headings: headingsOf(content),
    text: plainText(content).slice(0, 6000),
    order,
    isIndex,
    open: Boolean(data.open),
    accordion: Boolean(data.accordion),
    parentKey: dirs.map((d) => d.slug).join("/"),
    parentOrders: dirs.map((d) => d.order),
  };
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.mdx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function loadPages() {
  const pages = walk(docsDir)
    .map(readPage)
    .filter((page) => page.title)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

  const missing = walk(docsDir).map(readPage).filter((page) => !page.title);
  if (missing.length) {
    console.error(
      `Docs need a frontmatter title:\n${missing.map((page) => `  ${page.file}`).join("\n")}`,
    );
    process.exit(1);
  }

  return pages;
}

function buildTree(pages) {
  const root = { children: [], groups: new Map() };

  const groupFor = (keys, orders = []) => {
    let node = root;
    const walked = [];
    for (const [index, key] of keys.entries()) {
      walked.push(key);
      const id = walked.join("/");
      if (!node.groups.has(id)) {
        const group = {
          kind: "group",
          key: id,
          title: humanize(key),
          order: orders[index] ?? 999,
          open: false,
          accordion: false,
          children: [],
          groups: new Map(),
        };
        node.groups.set(id, group);
        node.children.push(group);
      }
      node = node.groups.get(id);
    }
    return node;
  };

  for (const page of pages) {
    const keys = page.parentKey ? page.parentKey.split("/") : [];
    const group = groupFor(keys, page.parentOrders);

    // The directory index carries the group title and whether it opens by default.
    const isDirIndex = page.isIndex && keys.length > 0;
    if (isDirIndex) {
      group.title = page.title;
      group.order = page.order;
      group.path = page.route;
      group.accordion = Boolean(page.accordion);
      group.open = page.open !== false;
      continue;
    }

    group.children.push({
      kind: "page",
      key: page.route,
      title: page.title,
      path: page.route,
      order: page.order,
    });
  }

  const sort = (node) => {
    node.children.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
    for (const child of node.children) if (child.kind === "group") sort(child);
  };
  sort(root);

  // Drop the helper maps before writing JSON.
  const clean = (node) => ({
    kind: "group",
    key: node.key,
    title: node.title,
    order: node.order,
    accordion: node.accordion ?? false,
    open: node.open ?? false,
    ...(node.path ? { path: node.path } : {}),
    children: node.children.map((child) =>
      child.kind === "group" ? clean(child) : { kind: "page", key: child.key, title: child.title, path: child.path, order: child.order },
    ),
  });

  return root.children.map((child) =>
    child.kind === "group"
      ? clean(child)
      : { kind: "page", key: child.key, title: child.title, path: child.path, order: child.order },
  );
}

function flattenTree(tree, out = []) {
  for (const node of tree) {
    if (node.kind === "page") out.push(node.path);
    else {
      if (node.path) out.push(node.path);
      flattenTree(node.children, out);
    }
  }
  return out;
}

function markdownCopy(page) {
  const body = page.source
    .replace(/(\]\()\/(?!\/)/g, `$1${SITE_URL}${BASE_PATH}/`);

  return `# ${page.title}\n\n${page.description ? `> ${page.description}\n\n` : ""}${body.trim()}\n`;
}

function absolute(route) {
  return `${SITE_URL}${BASE_PATH}${route}`;
}

// The docs Contributing page mirrors the root CONTRIBUTING.md, so the repo has one copy.
function writeContributing() {
  const source = path.resolve(siteRoot, "..", "CONTRIBUTING.md");
  if (!fs.existsSync(source)) return;

  const markdown = fs
    .readFileSync(source, "utf8")
    .replace(/^#\s+.*\n/, "")
    .trimStart()
    .replace(/\]\((?!https?:\/\/|#|\/)([^)]+)\)/g, `](${REPO_URL}/blob/main/$1)`);

  const page = [
    "---",
    'title: "Contributing"',
    'description: "Set up the repo, add a gateway, and change these docs."',
    "---",
    "",
    "This page is generated from [`CONTRIBUTING.md`](" + `${REPO_URL}/blob/main/CONTRIBUTING.md` + ") in the repository root.",
    "",
    markdown,
    "",
  ].join("\n");

  fs.writeFileSync(path.join(docsDir, "06_contributing.mdx"), page);
}

function write() {
  writeContributing();
  const pages = loadPages();
  if (!pages.length) {
    console.error("No docs found in site/docs.");
    process.exit(1);
  }

  const tree = buildTree(pages);
  const flat = flattenTree(tree);
  const byRoute = new Map(pages.map((page) => [page.route, page]));
  const ordered = flat.map((route) => byRoute.get(route)).filter(Boolean);

  const nav = ordered.map((page, index) => ({
    route: page.route,
    title: page.title,
    prev: ordered[index - 1]?.route,
    next: ordered[index + 1]?.route,
  }));

  fs.mkdirSync(generatedDir, { recursive: true });
  fs.writeFileSync(
    path.join(generatedDir, "docs.json"),
    `${JSON.stringify(
      {
        base: BASE_PATH,
        siteUrl: SITE_URL,
        pages: ordered.map((page) => ({
          route: page.route,
          title: page.title,
          description: page.description,
          section: page.section,
          file: page.file,
          headings: page.headings,
        })),
        nav,
        tree,
      },
      null,
      2,
    )}\n`,
  );

  fs.rmSync(mdDir, { recursive: true, force: true });
  for (const page of ordered) {
    const target = path.join(publicDir, "md", `${page.route}.md`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, markdownCopy(page));
  }

  const sections = new Map();
  for (const page of ordered) {
    const list = sections.get(page.section) ?? [];
    list.push(page);
    sections.set(page.section, list);
  }

  const llms = [
    "# Kassa",
    "",
    "> One open TypeScript API for payment gateways in every market. List how customers can pay, send them to the gateway's hosted checkout, and confirm the payment safely. Runs on Node, Bun, Deno and edge runtimes.",
    "",
    "Every page is also available as plain markdown by appending `.md` to its URL.",
    "",
  ];
  for (const [section, list] of sections) {
    llms.push(`## ${section}`, "");
    for (const page of list) {
      llms.push(`- [${page.title}](${absolute(page.route)})${page.description ? `: ${page.description}` : ""}`);
    }
    llms.push("");
  }
  fs.writeFileSync(path.join(publicDir, "llms.txt"), llms.join("\n"));

  fs.writeFileSync(
    path.join(publicDir, "search-index.json"),
    JSON.stringify(
      ordered.map((page) => ({
        route: page.route,
        title: page.title,
        section: page.section,
        description: page.description,
        headings: page.headings.map((heading) => heading.text),
        text: page.text,
      })),
    ),
  );

  console.log(`Docs: ${ordered.length} pages, ${tree.length} top-level sections.`);
}

write();
