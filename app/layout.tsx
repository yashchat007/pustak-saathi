import type { Metadata } from "next";
import { Fraunces, Noto_Sans_Devanagari, Source_Sans_3, Tiro_Devanagari_Hindi } from "next/font/google";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
});

const sourceSans = Source_Sans_3({
  variable: "--font-body",
  subsets: ["latin"],
});

const tiro = Tiro_Devanagari_Hindi({
  variable: "--font-hindi",
  weight: "400",
  subsets: ["devanagari", "latin"],
});

const notoDevanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  subsets: ["latin", "devanagari"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Pustak Saathi",
  description: "Upload a book, read a short Hindi summary, and listen along.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${fraunces.variable} ${sourceSans.variable} ${tiro.variable} ${notoDevanagari.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
