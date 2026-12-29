import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router";
import { Header } from "./components/header";
import { SearchDialog } from "./components/search";
import { FIRST_PAGE } from "./lib/docs";
import { DocsPage } from "./pages/docs";
import { Home } from "./pages/home";
import { NotFound } from "./pages/not-found";

export default function App() {
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === "/" && !typing) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Header onOpenSearch={() => setSearchOpen(true)} />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/docs" element={<Navigate to={FIRST_PAGE} replace />} />
        <Route path="/docs/*" element={<DocsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
