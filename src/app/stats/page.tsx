import type { Metadata } from "next";
import { StatsView } from "@/ui/StatsView";

export const metadata: Metadata = { title: "stats" };

export default function Stats() {
  return (
    <main className="page">
      <h1>stats</h1>
      <StatsView />
    </main>
  );
}
