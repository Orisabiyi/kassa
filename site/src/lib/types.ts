export interface DocHeading {
  level: number;
  text: string;
  id: string;
}

export interface DocPageMeta {
  route: string;
  title: string;
  description: string;
  section: string;
  file: string;
  headings: DocHeading[];
}

export interface DocNav {
  route: string;
  title: string;
  prev?: string;
  next?: string;
}

export type DocTreeNode =
  | { kind: "page"; key: string; title: string; path: string; order: number }
  | {
      kind: "group";
      key: string;
      title: string;
      order: number;
      accordion: boolean;
      open: boolean;
      path?: string;
      children: DocTreeNode[];
    };

export interface DocsData {
  base: string;
  siteUrl: string;
  pages: DocPageMeta[];
  nav: DocNav[];
  tree: DocTreeNode[];
}
