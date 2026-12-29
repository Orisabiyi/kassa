import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowRight, MagnifyingGlass, X } from "@phosphor-icons/react";
import { BASE } from "../config";

interface Entry {
  route: string;
  title: string;
  section: string;
  description: string;
  headings: string[];
  text: string;
}

interface Result {
  entry: Entry;
  heading?: string;
  score: number;
}

function search(index: Entry[], query: string): Result[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];

  const results: Result[] = [];

  for (const entry of index) {
    const title = entry.title.toLowerCase();
    const headings = entry.headings.join(" ").toLowerCase();
    const body = `${entry.description} ${entry.text}`.toLowerCase();

    let score = 0;
    let missing = false;

    for (const term of terms) {
      if (title.includes(term)) score += 6;
      else if (headings.includes(term)) score += 3;
      else if (body.includes(term)) score += 1;
      else missing = true;
    }

    if (missing) continue;

    const heading = entry.headings.find((item) => item.toLowerCase().includes(terms[0] ?? ""));
    results.push({ entry, heading, score });
  }

  return results.sort((a, b) => b.score - a.score).slice(0, 8);
}

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<Entry[] | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open || index) return;
    fetch(`${BASE}search-index.json`)
      .then((response) => (response.ok ? response.json() : []))
      .then((data: Entry[]) => setIndex(data))
      .catch(() => setIndex([]));
  }, [open, index]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const id = window.setTimeout(() => input.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const results = useMemo(() => search(index ?? [], query), [index, query]);

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((current) => Math.min(current + 1, results.length - 1));
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((current) => Math.max(current - 1, 0));
      }
      if (event.key === "Enter") {
        const result = results[active] ?? results[0];
        if (!result) return;
        event.preventDefault();
        onClose();
        navigate(result.entry.route);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, results, active, navigate, onClose]);

  if (!open) return null;

  return (
    <div className="search-overlay" role="presentation" onMouseDown={onClose}>
      <div
        className="search-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Search the docs"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="search-field">
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            placeholder="Search the docs"
            aria-label="Search the docs"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div className="search-results">
          {index === null ? <p className="search-empty">Loading</p> : null}
          {index !== null && query && results.length === 0 ? (
            <p className="search-empty">No page matches &ldquo;{query}&rdquo;.</p>
          ) : null}
          {!query && index !== null ? (
            <p className="search-empty">
              Try &ldquo;webhook&rdquo;, &ldquo;idempotency&rdquo; or &ldquo;Stripe&rdquo;. Open this
              box with <kbd>Cmd</kbd> <kbd>K</kbd>.
            </p>
          ) : null}

          {results.map((result, i) => (
            <Link
              key={result.entry.route}
              to={result.entry.route}
              className={i === active ? "search-result active" : "search-result"}
              onClick={onClose}
              onMouseEnter={() => setActive(i)}
            >
              <span className="search-result-main">
                <span className="search-result-title">{result.entry.title}</span>
                <span className="search-result-context">
                  {result.heading ? `${result.heading} · ${result.entry.section}` : result.entry.section}
                </span>
              </span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
