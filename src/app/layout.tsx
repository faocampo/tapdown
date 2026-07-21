import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Curve — Product delivery, connected", template: "%s · Curve" },
  description: "Plan initiatives, ship projects, and keep every team in the Curve.",
  applicationName: "Curve",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
