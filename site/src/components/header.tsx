import { Link, NavLink } from "react-router";
import { GithubLogo, MagnifyingGlass } from "@phosphor-icons/react";
import { REPO_URL } from "../config";
import { ThemeToggle } from "./theme-toggle";

export function Logo({ home = false }: { home?: boolean }) {
  const content = (
    <>
      <span className="logo-mark" aria-hidden="true">
        k
      </span>
      <span className="logo-word">Kassa</span>
    </>
  );

  return home ? (
    <span className="logo">{content}</span>
  ) : (
    <Link to="/" className="logo" aria-label="Kassa home">
      {content}
    </Link>
  );
}

export function Header({ onOpenSearch }: { onOpenSearch: () => void }) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <Logo />

        <nav className="header-nav" aria-label="Main">
          <NavLink to="/docs" className="nav-link">
            Docs
          </NavLink>
          <NavLink to="/docs/gateways" className="nav-link">
            Gateways
          </NavLink>
          <NavLink to="/docs/api/kassa" className="nav-link">
            API
          </NavLink>
        </nav>

        <div className="header-actions">
          <button type="button" className="search-trigger" onClick={onOpenSearch}>
            <MagnifyingGlass size={15} aria-hidden="true" />
            <span className="search-trigger-label">Search docs</span>
            <kbd className="search-trigger-key">K</kbd>
          </button>

          <a
            className="icon-button"
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Kassa on GitHub"
          >
            <GithubLogo size={17} />
          </a>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
