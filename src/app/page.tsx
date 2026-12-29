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
        <FullscreenControl />
        <span>
          <kbd>alt</kbd>+<kbd>r</kbd> restarts the test, <kbd>alt</kbd>+
          <kbd>q</kbd> quits it
        </span>
        <Legend />
      </footer>
    </>
  );
}
