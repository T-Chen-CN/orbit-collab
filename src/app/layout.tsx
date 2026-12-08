import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "misans/lib/Normal/MiSansVF.min.css";
import { ThemeProvider } from "next-themes";
import { MotionProvider } from "@/design-system/motion";
import "./globals.css";

export const metadata: Metadata = {
  title: "Orbit · 星轨研发协作平台",
  description: "面向多人长周期大型项目的现代化看板、甘特排期、人员负载与开放 MCP 协作平台",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="antialiased selection:bg-accent-soft selection:text-accent">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          <MotionProvider>{children}</MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
