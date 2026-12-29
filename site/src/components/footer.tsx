import { Link } from "react-router";
import { REPO_URL } from "../config";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-line">
        <span className="footer-name">Kassa</span>
        <nav className="footer-nav" aria-label="Footer">
          <Link to="/docs/api/kassa">API reference</Link>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <Link to="/docs/get-started">Get started</Link>
        </nav>
      </div>
    </footer>
  );
}
