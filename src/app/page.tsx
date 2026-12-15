import { Practice } from "@/ui/Practice";
import { ThemeToggle } from "@/ui/ThemeToggle";

export default function Home() {
  return (
    <main className="home">
      <header className="topbar">
        <h1 className="title">vimonkeytype</h1>
        <ThemeToggle />
      </header>
      <Practice />
      <footer className="footnote">
        free practice with motions, insert mode and undo. <kbd>alt</kbd>+
        <kbd>r</kbd> resets the text
      </footer>
    </main>
  );
}
