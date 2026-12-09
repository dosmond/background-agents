import type { Metadata } from "next";
import { Providers } from "./providers";
import { APP_FAVICON_URL, APP_NAME } from "@/lib/site-config";
import "./globals.css";

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Background coding agent for your team",
  icons: { icon: APP_FAVICON_URL },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
