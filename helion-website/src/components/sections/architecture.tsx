"use client";

import { motion } from "framer-motion";

const layers = [
  {
    name: "UIs",
    subtitle: "CLI · Desktop · Server · Gateways",
    icon: "🖥️",
  },
  {
    name: "Headless Core",
    subtitle: "Agent Loop · Types · Event Stream",
    icon: "⚡",
    highlight: true,
  },
  {
    name: "Subsystems",
    subtitle: "Context · Tools · Permissions · Sessions · Repo Map",
    icon: "🔧",
  },
  {
    name: "Provider Layer",
    subtitle: "Anthropic · OpenAI · Groq · Ollama · vLLM",
    icon: "🔌",
  },
  {
    name: "External",
    subtitle: "Cloud APIs · Local Servers · MCP · Filesystem",
    icon: "☁️",
  },
];

const principles = [
  {
    title: "Provider Boundary is Sacred",
    code: "agent-core never imports a provider SDK",
  },
  {
    title: "Every Call Validated",
    code: "tool calls validated against JSON Schema via ajv",
  },
  {
    title: "Atomic Writes",
    code: "tmpfile → fsync → rename for every mutation",
  },
  {
    title: "One Event Stream",
    code: "AsyncIterable<AgentEvent> for every UI surface",
  },
];

export function ArchitectureSection() {
  return (
    <section id="architecture" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute inset-0 grid-pattern opacity-30" />
      <div className="absolute bottom-0 right-0 w-[600px] h-[600px] bg-white/[0.01] blur-[120px]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-16"
        >
          <h2 className="text-[36px] sm:text-[48px] font-bold mb-4 tracking-[-0.02em]">
            <span className="text-white">Architecture</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[560px] mx-auto">
            A clean, layered design. Nothing about the UI leaks into the core.
            Nothing about a provider leaks into the core.
          </p>
        </motion.div>

        <div className="grid lg:grid-cols-2 gap-12 items-start">
          <motion.div
            initial={{ opacity: 0, x: -16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            {layers.map((layer, i) => (
              <motion.div
                key={layer.name}
                initial={{ opacity: 0, x: -16 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] }}
                className={`relative p-5 rounded-[16px] glass ${
                  layer.highlight
                    ? "border-white/[0.12] bg-white/[0.04]"
                    : ""
                }`}
              >
                <div className="flex items-center gap-4">
                  <span className="text-xl w-8 text-center">{layer.icon}</span>
                  <div>
                    <h3 className="font-semibold text-white text-[15px]">
                      {layer.name}
                    </h3>
                    <p className="text-[13px] text-[#A3A3A3]">{layer.subtitle}</p>
                  </div>
                </div>
                {i < layers.length - 1 && (
                  <div className="absolute left-[2.25rem] -bottom-3 w-[1px] h-3 bg-white/[0.08]" />
                )}
              </motion.div>
            ))}
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-4"
          >
            <h3 className="text-[20px] font-semibold text-white mb-6">
              Non-Negotiable Constraints
            </h3>
            {principles.map((principle, i) => (
              <motion.div
                key={principle.title}
                initial={{ opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: 0.3 + i * 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="p-5 rounded-[16px] glass"
              >
                <h4 className="font-medium text-white text-[15px] mb-1.5">
                  {principle.title}
                </h4>
                <code className="text-[13px] text-[#A3A3A3] font-mono">
                  {principle.code}
                </code>
              </motion.div>
            ))}

            <div className="p-6 rounded-[20px] border border-white/[0.08] bg-white/[0.03] mt-6">
              <div className="flex items-center gap-2.5 mb-4">
                <div className="w-2 h-2 rounded-full bg-[#A3A3A3] animate-pulse" />
                <span className="text-[14px] font-medium text-[#A3A3A3]">
                  Performance Budgets
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 text-[13px]">
                <div>
                  <span className="text-[#737373]">First token</span>
                  <span className="block text-white font-mono mt-0.5">
                    ≤ 1.5s p95
                  </span>
                </div>
                <div>
                  <span className="text-[#737373]">File read</span>
                  <span className="block text-white font-mono mt-0.5">
                    ≤ 50ms p95
                  </span>
                </div>
                <div>
                  <span className="text-[#737373]">CLI startup</span>
                  <span className="block text-white font-mono mt-0.5">
                    ≤ 200ms p95
                  </span>
                </div>
                <div>
                  <span className="text-[#737373]">TUI render</span>
                  <span className="block text-white font-mono mt-0.5">
                    ≤ 16ms p95
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
