import type { ComponentType } from "react";
import generated from "../generated/docs.json";
import type { DocPageMeta, DocsData } from "./types";

export const docs = generated as unknown as DocsData;

export const PAGES: DocPageMeta[] = docs.pages;
export const TREE = docs.tree;
export const NAV = docs.nav;

export const PAGE_BY_ROUTE = new Map(PAGES.map((page) => [page.route, page]));
export const NAV_BY_ROUTE = new Map(NAV.map((entry) => [entry.route, entry]));

const MODULES = import.meta.glob("../../docs/**/*.{md,mdx}", { eager: true }) as Record<
  string,
  { default: ComponentType<Record<string, unknown>> }
>;

export const FIRST_PAGE = PAGES[0]?.route ?? "/docs";

export function contentFor(page: DocPageMeta): ComponentType<Record<string, unknown>> {
  const module = MODULES[`../../${page.file}`];
  if (!module) throw new Error(`No MDX module for ${page.file}. Run the content script.`);
  return module.default;
}

export function markdownUrl(route: string): string {
  return `${import.meta.env.BASE_URL}md${route}.md`;
}
