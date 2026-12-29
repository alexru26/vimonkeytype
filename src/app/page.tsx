import { FullscreenControl } from "@/ui/FullscreenControl";
import { Legend } from "@/ui/Legend";
import { PracticeScreen } from "@/ui/PracticeScreen";

export default function Home() {
  return (
    <>
      <main className="home">
        <PracticeScreen />
      </main>
      <footer className="footnote">
        <span className="shortcuts">
          <FullscreenControl />
          <kbd>alt</kbd>+<kbd>r</kbd> to restart, <kbd>alt</kbd>+<kbd>q</kbd> to
          quit
        </span>
        <Legend />
      </footer>
    </>
  );
}
