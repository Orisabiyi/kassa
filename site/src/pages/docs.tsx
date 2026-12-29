import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  CaretDown,
  Check,
  Copy,
  List,
  PencilSimple,
  X,
} from "@phosphor-icons/react";
import { MDXProvider } from "@mdx-js/react";
import { editUrl, ISSUES_URL } from "../config";
import { NAV_BY_ROUTE, PAGE_BY_ROUTE, TREE, contentFor, markdownUrl } from "../lib/docs";
import type { DocPageMeta, DocTreeNode } from "../lib/types";
import { mdxComponents } from "../components/mdx";
import { useCopy } from "../lib/use-copy";
import { NotFound } from "./not-found";

function normalize(pathname: string): string {
  const path = pathname.replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

function CopyMarkdown({ route }: { route: string }) {
  const [copied, copy] = useCopy();
  const [failed, setFailed] = useState(false);

  async function copyPage() {
    try {
      const response = await fetch(markdownUrl(route));
      if (!response.ok) throw new Error("No markdown copy");
      await copy(await response.text());
    } catch {
      setFailed(true);
      window.setTimeout(() => setFailed(false), 2000);
    }
  }

  return (
    <button type="button" className="doc-action" onClick={copyPage}>
      {copied ? <Check size={15} weight="bold" /> : <Copy size={15} />}
      <span>{failed ? "Copy failed" : copied ? "Copied" : "Copy as markdown"}</span>
    </button>
  );
}

function SidebarNode({ node, depth }: { node: DocTreeNode; depth: number }) {
  // Accordions start at their frontmatter value. Other groups are always open.
  const [open, setOpen] = useState(node.kind === "group" && node.accordion ? node.open : true);

  if (node.kind === "page") {
    return (
      <NavLink
        to={node.path}
        className="sidebar-link"
        style={{ paddingLeft: `${12 + depth * 12}px` }}
      >
        {node.title}
      </NavLink>
    );
  }

  const collapsible = node.accordion;

  return (
    <div className="sidebar-group">
      <div className="sidebar-group-head" style={{ paddingLeft: `${12 + depth * 12}px` }}>
        {node.path ? (
          <NavLink to={node.path} className="sidebar-group-title" end>
            {node.title}
          </NavLink>
        ) : (
          <span className="sidebar-group-title">{node.title}</span>
        )}
        {collapsible ? (
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} ${node.title}`}
            onClick={() => setOpen(!open)}
          >
            <CaretDown size={13} weight="bold" className={open ? "caret open" : "caret"} />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="sidebar-children">
          {node.children.map((child) => (
            <SidebarNode key={child.key} node={child} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function useActiveHeading(ids: string[]): string {
  const [active, setActive] = useState("");

  useEffect(() => {
    if (!ids.length) return;

    const headings = ids
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => Boolean(element));

    if (!headings.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActive(visible[0].target.id);
      },
      { rootMargin: "-72px 0px -70% 0px", threshold: [0, 1] },
    );

    for (const heading of headings) observer.observe(heading);
    return () => observer.disconnect();
  }, [ids]);

  return active;
}

function DocPage({ page }: { page: DocPageMeta }) {
  const Content = useMemo(() => contentFor(page), [page]);
  const nav = NAV_BY_ROUTE.get(page.route);
  const toc = page.headings.filter((heading) => heading.level === 2 || heading.level === 3);
  const active = useActiveHeading(toc.map((heading) => heading.id));

  return (
    <article className="doc">
      <header className="doc-header">
        <p className="doc-breadcrumb">
          <Link to="/docs">Docs</Link>
          <span aria-hidden="true">/</span>
          <span>{page.section}</span>
        </p>
        <h1>{page.title}</h1>
        {page.description ? <p className="doc-description">{page.description}</p> : null}
        <div className="doc-actions">
          <CopyMarkdown route={page.route} />
          <a className="doc-action" href={markdownUrl(page.route)} target="_blank" rel="noreferrer">
            Raw markdown
          </a>
          <a className="doc-action" href={editUrl(page.file)} target="_blank" rel="noreferrer">
            <PencilSimple size={15} />
            <span>Edit this page</span>
          </a>
        </div>
      </header>

      <div className="doc-body">
        <MDXProvider components={mdxComponents}>
          <Content />
        </MDXProvider>
      </div>

      <footer className="doc-footer">
        <nav className="doc-pager" aria-label="Docs pages">
          {nav?.prev ? (
            <Link to={nav.prev} className="pager-link pager-prev">
              <ArrowLeft size={15} />
              <span>
                <span className="pager-label">Previous</span>
                {PAGE_BY_ROUTE.get(nav.prev)?.title}
              </span>
            </Link>
          ) : (
            <span />
          )}
          {nav?.next ? (
            <Link to={nav.next} className="pager-link pager-next">
              <span>
                <span className="pager-label">Next</span>
                {PAGE_BY_ROUTE.get(nav.next)?.title}
              </span>
              <ArrowRight size={15} />
            </Link>
          ) : null}
        </nav>
      </footer>
    </article>
  );
}

export function DocsPage() {
  const location = useLocation();
  const route = normalize(location.pathname);
  const page = PAGE_BY_ROUTE.get(route);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [route]);

  useEffect(() => {
    if (location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    } else {
      window.scrollTo({ top: 0 });
    }
  }, [route, location.hash]);

  const toc = page?.headings.filter((heading) => heading.level === 2 || heading.level === 3) ?? [];
  const active = useActiveHeading(toc.map((heading) => heading.id));

  if (!page) return <NotFound />;

  return (
    <div className="docs-layout">
      <div className="docs-mobile-bar">
        <button type="button" className="docs-menu-button" onClick={() => setMenuOpen(true)}>
          <List size={16} />
          Docs menu
        </button>
        <span className="docs-mobile-title">{page.title}</span>
      </div>

      {menuOpen ? <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} /> : null}

      <aside className={menuOpen ? "docs-sidebar open" : "docs-sidebar"}>
        <div className="sidebar-mobile-head">
          <Link to="/docs">All docs</Link>
          <button
            type="button"
            className="icon-button"
            aria-label="Close docs menu"
            onClick={() => setMenuOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar" aria-label="Docs">
          {TREE.map((node) => (
            <SidebarNode key={node.key} node={node} depth={0} />
          ))}
        </nav>

        <div className="sidebar-foot">
          <a href={`${ISSUES_URL}/new`} target="_blank" rel="noreferrer">
            Report a docs problem
          </a>
        </div>
      </aside>

      <div className="docs-main">
        <DocPage page={page} />

        {toc.length > 1 ? (
          <aside className="docs-toc" aria-label="On this page">
            <p className="toc-title">On this page</p>
            <ul>
              {toc.map((heading) => (
                <li key={heading.id} className={heading.level === 3 ? "toc-item toc-sub" : "toc-item"}>
                  <a
                    href={`#${heading.id}`}
                    className={active === heading.id ? "active" : undefined}
                  >
                    {heading.text}
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
