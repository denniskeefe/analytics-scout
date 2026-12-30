import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Analytics Scout",
  description:
    "Find the Google Analytics, Tag Manager, Ads and AdSense IDs a website uses, and other domains that share them.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans">
        <header className="border-b border-border">
          <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4">
            <Link href="/" className="font-semibold tracking-tight">
              Analytics Scout
            </Link>
            <nav className="flex gap-5 text-sm text-muted">
              <Link href="/terms" className="hover:text-foreground">
                Terms &amp; privacy
              </Link>
              <a
                href="https://github.com/denniskeefe/analytics-scout"
                className="hover:text-foreground"
              >
                Source
              </a>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-10">{children}</main>
        <footer className="border-t border-border">
          <p className="mx-auto max-w-4xl px-5 py-4 text-xs text-muted">
            Passive OSINT. Results come from third-party data and may be incomplete or out of date.
          </p>
        </footer>
        <Analytics />
      </body>
    </html>
  );
}
