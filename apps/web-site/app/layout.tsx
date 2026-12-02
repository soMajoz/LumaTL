import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "LumaTL — каталог и лаунчер игровых переводов",
  description: "Выберите игру в каталоге LumaTL — лаунчер подключит перевод при запуске совместимого проекта.",
  metadataBase: new URL("https://lumatl.ru"),
  openGraph: {
    title: "LumaTL — каталог и лаунчер игровых переводов",
    description: "Выберите игру в каталоге LumaTL — лаунчер подключит перевод при запуске совместимого проекта.",
    locale: "ru_RU",
    type: "website",
  },
};
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="ru"><body>{children}</body></html>; }
