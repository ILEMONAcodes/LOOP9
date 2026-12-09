import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lulu OIDC Test App",
  description: "Minimal relying-party test application for Lulu OIDC",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
