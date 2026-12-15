import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "vimonkeytype",
  description:
    "Practice vim and neovim commands until they become muscle memory.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
