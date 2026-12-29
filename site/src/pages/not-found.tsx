import { Link } from "react-router";
import { ArrowLeft, MagnifyingGlass } from "@phosphor-icons/react";

export function NotFound() {
  return (
    <div className="not-found">
      <p className="not-found-code">404</p>
      <h1>That page is not in the docs.</h1>
      <p>The link may be old, or the page may have moved.</p>
      <div className="not-found-actions">
        <Link to="/docs" className="button button-primary">
          <ArrowLeft size={16} />
          Back to the docs
        </Link>
        <Link to="/docs/get-started" className="button button-secondary">
          <MagnifyingGlass size={16} />
          Start with the quick start
        </Link>
      </div>
    </div>
  );
}
