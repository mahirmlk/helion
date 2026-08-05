"use client";

import { motion } from "framer-motion";
import { ArrowRight, Github, Terminal, BookOpen } from "lucide-react";
import Link from "next/link";

export function CTASection() {
  return (
    <section id="get-started" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1000px] h-[600px] bg-white/[0.02] blur-[160px]" />
      <div className="absolute bottom-0 left-1/4 w-[400px] h-[400px] bg-white/[0.01] blur-[120px]" />

      <div className="relative z-10 max-w-[800px] mx-auto px-6 text-center">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <h2 className="text-[40px] sm:text-[48px] lg:text-[56px] font-bold mb-6 tracking-[-0.02em] leading-[1.1]">
            <span className="text-white">Start building</span>
            <br />
            <span className="text-white">with Helion today.</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[480px] mx-auto mb-10 leading-relaxed">
            Open source, no login required. Install Helion and start coding with
            your favorite models in minutes.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-14"
        >
          <Link
            href="https://github.com/helion-ai/helion"
            target="_blank"
            className="flex items-center gap-2 px-8 py-3.5 rounded-full bg-white text-[#050505] font-medium text-[15px] hover:bg-white/90 transition-all duration-200"
          >
            <Github className="w-5 h-5" />
            View on GitHub
            <ArrowRight className="w-5 h-5" />
          </Link>
          <Link
            href="#docs"
            className="flex items-center gap-2 px-8 py-3.5 rounded-full border border-white/[0.12] text-white hover:bg-white/[0.06] transition-all duration-200 text-[15px]"
          >
            <BookOpen className="w-5 h-5" />
            Read the Docs
          </Link>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="inline-block"
        >
          <div className="p-6 rounded-[20px] glass">
            <div className="flex items-center gap-2.5 mb-4">
              <Terminal className="w-4 h-4 text-[#A3A3A3]" />
              <span className="text-[14px] text-[#A3A3A3]">Quick Install</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <code className="px-5 py-2.5 rounded-[12px] bg-[#111111] text-[#A3A3A3] font-mono text-[13px] border border-white/[0.06]">
                brew install helion-ai/tap/helion
              </code>
              <code className="px-5 py-2.5 rounded-[12px] bg-[#111111] text-[#A3A3A3] font-mono text-[13px] border border-white/[0.06]">
                scoop install helion
              </code>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
