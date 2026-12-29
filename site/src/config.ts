export const BASE = import.meta.env.BASE_URL;

/** Change this if the repository moves. Used for source links and "Edit on GitHub". */
export const GITHUB_REPO = (import.meta.env.VITE_GITHUB_REPO as string | undefined) ?? "Orisabiyi/kassa";
export const GITHUB_BRANCH = "main";
export const REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const ISSUES_URL = `${REPO_URL}/issues`;
export const NPM_URL = "https://www.npmjs.com/package/@kassajs/core";
export const PACKAGE_NAME = "@kassajs/core";
export const INSTALL_COMMAND = "pnpm add @kassajs/core";

export function sourceUrl(file: string): string {
  return `${REPO_URL}/blob/${GITHUB_BRANCH}/${file}`;
}

export function editUrl(file: string): string {
  return `${REPO_URL}/edit/${GITHUB_BRANCH}/${file}`;
}

/** Prefix a site-absolute path ("/docs/x") with the Pages base path. */
export function withBase(path: string): string {
  if (!path.startsWith("/")) return path;
  return `${BASE.replace(/\/$/, "")}${path}`;
}
