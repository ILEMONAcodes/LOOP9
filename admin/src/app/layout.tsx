import "./globals.css";
import type { Viewport } from "next";

// viewport-fit=cover makes env(safe-area-inset-*) work on notched phones (tab bar, header, sheets).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#212529",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
