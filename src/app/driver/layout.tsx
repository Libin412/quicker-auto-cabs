import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Quicker Auto — Driver Portal",
  manifest: "/driver-manifest.webmanifest",
};

export default function DriverLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
