import type { Metadata } from "next";
import { SiteHeader } from "@/ui/SiteHeader";
import { PALETTE_CSS } from "@/ui/palettes";
import { THEME_SCRIPT } from "@/ui/theme";
import "./globals.css";

export const metadata: Metadata = {
  // Previews of a shared link need full addresses.
  metadataBase: new URL("https://alexru26.github.io/vimonkeytype/"),
  title: { default: "vimonkeytype", template: "%s - vimonkeytype" },
  description:
    "Practice vim and neovim commands until they become muscle memory.",
  alternates: { canonical: "./" },
  openGraph: {
    type: "website",
    siteName: "vimonkeytype",
    url: "./",
    // Named here and not found as `app/opengraph-image.png`, since Next.js
    // adds the base path to those, which `metadataBase` already has.
    images: {
      url: "opengraph-image.png",
      width: 1200,
      height: 630,
      alt: "A code editor with a part to delete marked in red, and the keys that do it, d i (",
    },
  },
  twitter: { card: "summary_large_image" },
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
