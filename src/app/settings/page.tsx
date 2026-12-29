import type { Metadata } from "next";
import { SettingsView } from "@/ui/SettingsView";

export const metadata: Metadata = { title: "settings" };

export default function Settings() {
  return (
    <main className="page">
      <h1>settings</h1>
      <SettingsView />
    </main>
  );
}
