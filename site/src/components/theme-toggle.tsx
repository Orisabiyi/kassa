import { Moon, Sun } from "@phosphor-icons/react";

function currentTheme(): "light" | "dark" {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function ThemeToggle() {
  function toggle() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("kassa-theme", next);
    } catch {
      // Storage can be blocked. The theme still applies for this page.
    }
  }

  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      aria-label="Toggle light and dark theme"
      onClick={toggle}
    >
      <Sun size={17} className="theme-icon theme-sun" aria-hidden="true" />
      <Moon size={17} className="theme-icon theme-moon" aria-hidden="true" />
    </button>
  );
}
