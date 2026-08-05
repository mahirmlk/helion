import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Helion — AI Coding Agent for Cloud & Local Models",
  description:
    "Open-source coding agent that works with Anthropic, OpenAI, Groq, Ollama, vLLM, and LM Studio. One headless core, multiple surfaces — CLI, Desktop, HTTP server.",
  keywords: [
    "AI coding agent",
    "open source",
    "CLI",
    "desktop",
    "Anthropic",
    "OpenAI",
    "Ollama",
    "local models",
    "code assistant",
  ],
  openGraph: {
    title: "Helion — AI Coding Agent",
    description:
      "Open-source coding agent for cloud and local models. No login, BYO providers.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#050505] text-white">
        {children}
      </body>
    </html>
  );
}
