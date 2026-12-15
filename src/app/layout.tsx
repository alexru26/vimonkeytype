import type { Metadata } from "next";
import { THEME_SCRIPT } from "@/ui/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "vimonkeytype",
  description:
    "Practice vim and neovim commands until they become muscle memory.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets `data-theme` before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
