import { PracticeScreen } from "@/ui/PracticeScreen";
import { ThemeToggle } from "@/ui/ThemeToggle";

export default function Home() {
  return (
    <main className="home">
      <header className="topbar">
        <h1 className="title">vimonkeytype</h1>
        <ThemeToggle />
      </header>
      <PracticeScreen />
      <footer className="footnote">
        <kbd>alt</kbd>+<kbd>r</kbd> restarts the test, <kbd>alt</kbd>+
        <kbd>q</kbd> quits it
      </footer>
    </main>
  );
}
