"use client";

import { motion } from "framer-motion";
import { BookOpen, Code2, Settings, Shield, Cpu, Layers } from "lucide-react";
import Link from "next/link";

const docs = [
  {
    icon: BookOpen,
    title: "Getting Started",
    description: "Install Helion, configure providers, and run your first session.",
    href: "#get-started",
  },
  {
    icon: Code2,
    title: "CLI Reference",
    description: "All commands, flags, and keyboard shortcuts for the Ink-based CLI.",
    href: "#cli",
  },
  {
    icon: Settings,
    title: "Configuration",
    description: "models.yaml, permissions.json, mcp.json, and custom commands.",
    href: "#",
  },
  {
    icon: Shield,
    title: "Security",
    description: "Permission engine, sandbox, path jail, and security policies.",
    href: "#",
  },
  {
    icon: Cpu,
    title: "Local Models",
    description: "Ollama, vLLM, LM Studio setup and the prompted fallback system.",
    href: "#",
  },
  {
    icon: Layers,
    title: "Architecture",
    description: "Deep dive into agent-core, event stream, and subsystem design.",
    href: "#architecture",
  },
];

export function DocsSection() {
  return (
    <section id="docs" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute inset-0 grid-pattern opacity-20" />
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-white/[0.01] blur-[120px]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-16"
        >
          <h2 className="text-[36px] sm:text-[48px] font-bold mb-4 tracking-[-0.02em]">
            <span className="text-white">Documentation</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[560px] mx-auto">
            Everything you need to get started, configure, and extend Helion.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {docs.map((doc, i) => (
            <motion.div
              key={doc.title}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.4, delay: i * 0.04, ease: [0.22, 1, 0.36, 1] }}
            >
              <Link
                href={doc.href}
                className="block p-6 rounded-[20px] glass glass-hover hover-lift transition-all duration-300 group h-full"
              >
                <div className="w-10 h-10 rounded-[12px] bg-white/[0.06] border border-white/[0.08] flex items-center justify-center mb-5 group-hover:bg-white/[0.1] transition-colors duration-300">
                  <doc.icon className="w-5 h-5 text-[#A3A3A3]" />
                </div>
                <h3 className="text-[16px] font-semibold mb-2 text-white">
                  {doc.title}
                </h3>
                <p className="text-[14px] text-[#A3A3A3] leading-[1.6]">
                  {doc.description}
                </p>
              </Link>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
