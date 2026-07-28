import "@fontsource-variable/figtree";
import "./globals.css";

import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { PwaRegistration } from "@/components/pwa-registration";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  title: {
    default: "nunc",
    template: "%s · nunc"
  },
  description: "A calm daily planner for deciding what matters now.",
  applicationName: "nunc",
  manifest: "/manifest.webmanifest",
  icons: {
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png"
      }
    ]
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Nunc"
  },
  robots: {
    index: false,
    follow: false
  }
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover"
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className="font-sans">
      <body className="bg-background text-foreground antialiased">
        <PwaRegistration />
        {children}
      </body>
    </html>
  );
}
