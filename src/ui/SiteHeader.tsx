"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FlavorToggle } from "./FlavorToggle";
import { ThemeToggle } from "./ThemeToggle";

const PAGES = [
  ["/", "practice"],
  ["/stats", "stats"],
  ["/settings", "settings"],
] as const;

/** The site's name, its pages, and the toggles that belong to the page. */
export function SiteHeader() {
  const path = usePathname().replace(/(.)\/$/, "$1");
  const practice = path === "/";
  return (
    <header className="topbar">
      <div className="topbar-start">
        {practice ? (
          <h1 className="title">vimonkeytype</h1>
        ) : (
          <Link className="title" href="/">
            vimonkeytype
          </Link>
        )}
        <nav className="site-nav" aria-label="pages">
          {PAGES.map(([href, name]) => (
            <Link
              key={href}
              href={href}
              aria-current={path === href ? "page" : undefined}
              // On the practice page a click leaves the keyboard to the
              // editor until the other page shows.
              onMouseDown={(event) => practice && event.preventDefault()}
            >
              {name}
            </Link>
          ))}
        </nav>
      </div>
      {/* The settings page has them among its settings. */}
      {path !== "/settings" && (
        <div className="topbar-controls">
          {practice && <FlavorToggle focusable={false} />}
          <ThemeToggle focusable={!practice} />
        </div>
      )}
    </header>
  );
}
