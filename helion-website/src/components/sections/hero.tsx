"use client";

import { motion } from "framer-motion";
import { TerminalAnimation } from "../terminal-animation";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

export function HeroSection() {
  return (
    <section className="relative min-h-screen flex items-center pt-[72px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute inset-0 grid-pattern opacity-50" />
      <div className="absolute top-1/4 left-1/3 -translate-y-1/2 w-[600px] h-[600px] rounded-full blur-[160px] bg-white/[0.02]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6 py-16 w-full">
        <div className="grid lg:grid-cols-[1fr_1.1fr] gap-12 lg:gap-16 items-center">
          <div>
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] text-[#A3A3A3] text-[13px] mb-8"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
              </span>
              Open Source · Local First · Bring Your Own Models
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
              className="text-[44px] sm:text-[56px] lg:text-[68px] font-bold tracking-[-0.03em] leading-[1.05] mb-6"
              style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
            >
              <span className="text-white">The coding agent</span>
              <br />
              <span className="text-white">that stays out of</span>
              <br />
              <span className="text-white">your way.</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="text-[16px] sm:text-[17px] text-[#A3A3A3] max-w-[480px] mb-10 leading-[1.7]"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              A unified environment for development, automation, and working
              with cloud and local models from a single workspace.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col sm:flex-row items-start gap-4"
            >
              <Link
                href="#get-started"
                className="flex items-center gap-2 px-6 py-3 rounded-[6px] bg-white text-[#050505] font-medium text-[14px] hover:bg-white/90 transition-all duration-200"
              >
                Get Started
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="https://github.com/helion-ai/helion"
                target="_blank"
                className="flex items-center gap-2 px-6 py-3 rounded-[6px] border border-white/[0.12] text-[#A3A3A3] hover:text-white hover:bg-white/[0.06] transition-all duration-200 text-[14px]"
              >
                View on GitHub
              </Link>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
          >
            <TerminalAnimation />
          </motion.div>
        </div>
      </div>
    </section>
  );
}
