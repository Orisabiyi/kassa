import type { ComponentType, ReactNode } from "react";
import { Link } from "react-router";
import { Info, Lightbulb, Warning } from "@phosphor-icons/react";
import { withBase } from "../config";
import { CodeBlock } from "./code-block";

type Props = Record<string, unknown> & { children?: ReactNode };

function Anchor({ href = "", children, ...rest }: Props & { href?: string }) {
  const url = String(href);

  if (/^https?:\/\//.test(url) || url.startsWith("mailto:")) {
    return (
      <a href={url} target="_blank" rel="noreferrer" {...rest}>
        {children}
      </a>
    );
  }

  if (url.startsWith("/docs") || url === "/docs" || url.startsWith("/#")) {
    return (
      <Link to={url} {...rest}>
        {children}
      </Link>
    );
  }

  if (url.startsWith("#")) {
    return (
      <a href={url} {...rest}>
        {children}
      </a>
    );
  }

  return (
    <a href={withBase(url)} {...rest}>
      {children}
    </a>
  );
}

function Heading({ level, id, children, ...rest }: Props & { level: 2 | 3; id?: string }) {
  const Tag = `h${level}` as "h2" | "h3";

  return (
    <Tag id={id} {...rest}>
      <a className="heading-anchor" href={`#${id ?? ""}`} aria-label="Link to this section">
        {children}
      </a>
    </Tag>
  );
}

function Table(props: Props) {
  return (
    <div className="table-scroll">
      <table {...props} />
    </div>
  );
}

const calloutIcons = {
  note: Info,
  tip: Lightbulb,
  warning: Warning,
};

export function Callout({
  type = "note",
  title,
  children,
}: {
  type?: keyof typeof calloutIcons;
  title?: string;
  children: ReactNode;
}) {
  const Icon = calloutIcons[type] ?? Info;

  return (
    <aside className={`callout callout-${type}`}>
      <Icon size={18} weight="bold" aria-hidden="true" />
      <div>
        {title ? <p className="callout-title">{title}</p> : null}
        <div className="callout-body">{children}</div>
      </div>
    </aside>
  );
}

export const mdxComponents = {
  a: Anchor,
  pre: CodeBlock,
  table: Table,
  h2: (props: Props) => <Heading level={2} {...props} />,
  h3: (props: Props) => <Heading level={3} {...props} />,
  Callout,
} satisfies Record<string, ComponentType<any>>;
