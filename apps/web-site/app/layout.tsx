import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "LumaTL | Light for translated stories", description: "Private translations for the games you already own." };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
