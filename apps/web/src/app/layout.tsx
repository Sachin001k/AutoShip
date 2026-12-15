import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = { title: "AutoShip", description: "Personal agent platform" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">
            AutoShip
          </Link>
          <nav>
            <Link href="/">Jobs</Link>
            <Link href="/doctor">Setup</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
