import type { Metadata } from "next";
import { SiteHeader } from "@/ui/SiteHeader";
import { PALETTE_CSS } from "@/ui/palettes";
import { THEME_SCRIPT } from "@/ui/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "vimonkeytype", template: "%s - vimonkeytype" },
  description:
    "Practice vim and neovim commands until they become muscle memory.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets `data-theme` and `data-palette` before React
    // hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: PALETTE_CSS }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <div className="site">
          <SiteHeader />
          {children}
        </div>
      </body>
    </html>
  );
}
