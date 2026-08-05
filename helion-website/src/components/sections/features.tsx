"use client";

import { motion } from "framer-motion";
import {
  Shield,
  Zap,
  Terminal,
  Layers,
  GitBranch,
  Brain,
  Plug,
  FileText,
  Lock,
  Cpu,
  Globe,
  Code2,
} from "lucide-react";

const features = [
  {
    icon: Shield,
    title: "No Login, BYO Providers",
    description:
      "Bring your own API key. Anthropic, OpenAI, Groq, OpenRouter, LiteLLM, self-hosted vLLM — Helion talks to anything.",
  },
  {
    icon: Terminal,
    title: "Multi-Surface",
    description:
      "One headless core powers the CLI, Desktop app, HTTP server, and gateways like Telegram. Same agent everywhere.",
  },
  {
    icon: Brain,
    title: "Plan Mode",
    description:
      "The agent proposes a plan; you approve before any tool runs. Toggle between plan and build with a single keystroke.",
  },
  {
    icon: Plug,
    title: "Tool-Server Protocol",
    description:
      "External tools plug in via the standard Model Context Protocol. GitHub, Postgres, Playwright, Figma — anything.",
  },
  {
    icon: FileText,
    title: "Session Journal",
    description:
      "Every file mutation is journaled. Undo, redo, resume, and share sessions as portable files.",
  },
  {
    icon: GitBranch,
    title: "Custom Commands",
    description:
      "Drop Markdown files into .helion/commands/ to add slash commands with frontmatter control and template variables.",
  },
  {
    icon: Lock,
    title: "Permission Engine",
    description:
      "Three-layer security: path jail, static rules, and interactive prompts. Every tool call is validated.",
  },
  {
    icon: Cpu,
    title: "Local Model Support",
    description:
      "Works with Ollama, vLLM, and LM Studio. The prompted fallback wraps any text completion provider.",
  },
  {
    icon: Layers,
    title: "Context Management",
    description:
      "Automatic context compaction with smart summarization. Stay within token budgets without losing context.",
  },
  {
    icon: Code2,
    title: "Type-Safe Core",
    description:
      "Strict TypeScript. No any. No unsafe casts. Every event is a discriminated union. The compiler enforces correctness.",
  },
  {
    icon: Zap,
    title: "Streaming Events",
    description:
      "AsyncIterable<AgentEvent> streams events as they happen. No buffering, no waiting. Real-time feedback.",
  },
  {
    icon: Globe,
    title: "MCP Integration",
    description:
      "Full Model Context Protocol support. stdio and HTTP+SSE servers. Tools go into the same registry seamlessly.",
  },
];

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.06,
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0 },
};

export function FeaturesSection() {
  return (
    <section id="features" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] bg-white/[0.01] blur-[120px]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-16"
        >
          <h2 className="text-[36px] sm:text-[48px] font-bold mb-4 tracking-[-0.02em]">
            <span className="text-white">Everything you need</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[560px] mx-auto">
            A complete coding agent with no compromises. Open source, extensible,
            and built for real work.
          </p>
        </motion.div>

        <motion.div
          variants={containerVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true }}
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {features.map((feature) => (
            <motion.div
              key={feature.title}
              variants={itemVariants}
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              className="group relative p-6 rounded-[20px] glass glass-hover hover-lift transition-all duration-300"
            >
              <div className="w-10 h-10 rounded-[12px] bg-white/[0.06] border border-white/[0.08] flex items-center justify-center mb-5 group-hover:bg-white/[0.1] transition-colors duration-300">
                <feature.icon className="w-5 h-5 text-[#A3A3A3]" />
              </div>
              <h3 className="text-[16px] font-semibold mb-2 text-white">
                {feature.title}
              </h3>
              <p className="text-[14px] text-[#A3A3A3] leading-[1.6]">
                {feature.description}
              </p>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
