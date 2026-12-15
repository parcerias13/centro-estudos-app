import type { Metadata } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  variable: "--font-source-serif",
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
});

// METADATA PROFISSIONAL PARA A DEMO
export const metadata: Metadata = {
  title: "StudyCloud",
  description: "Plataforma de automação e gestão de performance para centros de estudo.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // 1. O suppressHydrationWarning no html e body impede os falsos positivos das extensões
    // 2. lang="pt" evita que o browser sugira traduções na frente do cliente
    // 3. As variáveis das letras ficam no <html> para o Tailwind as resolver em todo o documento
    <html lang="pt" suppressHydrationWarning className={`${inter.variable} ${sourceSerif.variable}`}>
      <body suppressHydrationWarning className="font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
