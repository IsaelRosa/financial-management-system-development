import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "IME · Gestão Financeira — Instituto Mater Eucharistica",
  description:
    "Sistema de gestão financeira, fluxo de caixa e prestação de contas — Instituto Mater Eucharistica · Colégio Gratia Plena",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
