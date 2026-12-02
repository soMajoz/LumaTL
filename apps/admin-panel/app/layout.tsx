import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "LumaTL — панель управления",
  description: "Панель управления переводами и публикациями LumaTL.",
};
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="ru"><body>{children}</body></html>; }
