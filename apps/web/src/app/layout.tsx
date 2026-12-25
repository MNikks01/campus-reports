import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Campus Reports", template: "%s · Campus Reports" },
  description: "University administrators ask questions in plain words and get charts and tables from their own student data.",
};

// The API key exists only at run time: a page rendered during the build would say forever that it is missing.
export const dynamic = "force-dynamic";

const nav = "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">
        <header className="border-b border-zinc-200 dark:border-zinc-800">
          <nav className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-4 text-sm">
            <Link href="/" className="font-semibold">
              Campus Reports
            </Link>
            <Link href="/" className={nav}>
              Ask
            </Link>
            <Link href="/reports" className={nav}>
              Reports
            </Link>
            <Link href="/history" className={nav}>
              History
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
        <footer className="mx-auto max-w-5xl px-4 pb-8 text-xs text-zinc-600 dark:text-zinc-400">
          Queries run read-only on your own database. Check the SQL and the assumptions before you share a number.
        </footer>
      </body>
    </html>
  );
}
