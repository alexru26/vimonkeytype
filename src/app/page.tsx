import { Practice } from "@/ui/Practice";

export default function Home() {
  return (
    <main className="home">
      <header className="topbar">
        <h1 className="title">vimonkeytype</h1>
      </header>
      <Practice />
      <footer className="footnote">
        free practice with motions, insert mode and undo. <kbd>alt</kbd>+
        <kbd>r</kbd> resets the text
      </footer>
    </main>
  );
}
