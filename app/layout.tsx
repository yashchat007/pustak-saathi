import type { Metadata } from "next";
import type { ReactNode } from "react";
import {
  Fraunces,
  Noto_Sans_Bengali,
  Noto_Sans_Devanagari,
  Noto_Sans_Gujarati,
  Noto_Sans_Gurmukhi,
  Noto_Sans_Kannada,
  Noto_Sans_Malayalam,
  Noto_Sans_Oriya,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
  Source_Sans_3,
  Tiro_Devanagari_Hindi,
} from "next/font/google";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
  style: ["normal", "italic"],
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

const notoBengali = Noto_Sans_Bengali({
  variable: "--font-bengali",
  subsets: ["latin", "bengali"],
  display: "swap",
});

const notoTamil = Noto_Sans_Tamil({
  variable: "--font-tamil",
  subsets: ["latin", "tamil"],
  display: "swap",
});

const notoTelugu = Noto_Sans_Telugu({
  variable: "--font-telugu",
  subsets: ["latin", "telugu"],
  display: "swap",
});

const notoGujarati = Noto_Sans_Gujarati({
  variable: "--font-gujarati",
  subsets: ["latin", "gujarati"],
  display: "swap",
});

const notoKannada = Noto_Sans_Kannada({
  variable: "--font-kannada",
  subsets: ["latin", "kannada"],
  display: "swap",
});

const notoMalayalam = Noto_Sans_Malayalam({
  variable: "--font-malayalam",
  subsets: ["latin", "malayalam"],
  display: "swap",
});

const notoGurmukhi = Noto_Sans_Gurmukhi({
  variable: "--font-gurmukhi",
  subsets: ["latin", "gurmukhi"],
  display: "swap",
});

const notoOriya = Noto_Sans_Oriya({
  variable: "--font-oriya",
  subsets: ["latin", "oriya"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Pustak Saathi",
  description: "Upload a book, read a short summary in an Indian language, and listen along.",
};

const fontClass = [
  fraunces.variable,
  sourceSans.variable,
  tiro.variable,
  notoDevanagari.variable,
  notoBengali.variable,
  notoTamil.variable,
  notoTelugu.variable,
  notoGujarati.variable,
  notoKannada.variable,
  notoMalayalam.variable,
  notoGurmukhi.variable,
  notoOriya.variable,
].join(" ");

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="hi" className={fontClass}>
      <body>{children}</body>
    </html>
  );
}
