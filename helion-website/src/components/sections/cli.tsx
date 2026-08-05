"use client";

import { motion } from "framer-motion";
import { Terminal, Copy, Check } from "lucide-react";
import { useState } from "react";

const commands = [
  {
    label: "Interactive Session",
    command: "helion",
  },
  {
    label: "One-Shot Run",
    command: 'helion run -p "summarize src/"',
  },
  {
    label: "Use Local Model",
    command: "helion --model=qwen2.5-coder:7b",
  },
  {
    label: "Resume Session",
    command: "helion resume <session-id>",
  },
  {
    label: "Add Provider",
    command: "helion providers add anthropic",
  },
  {
    label: "Health Check",
    command: "helion doctor",
  },
];

const codeExample = `import { Agent } from '@helion/agent-core';
import { AnthropicProvider } from '@helion/provider-anthropic';
import { createReadTool, createBashTool, ToolRegistry } from '@helion/tools';
import { FileStore } from '@helion/fs';

const fs = new FileStore(process.cwd());
const tools = new ToolRegistry().registerAll([
  createReadTool(fs),
  createBashTool(),
]);

const agent = new Agent({
  provider: new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY! }),
  tools: tools.list(),
  systemPrompt: 'You are a careful coding assistant.',
  cwd: process.cwd(),
});

for await (const event of agent.run([{ role: 'user', content: 'Refactor src/foo.ts' }])) {
  console.log(event);
}`;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="p-1.5 rounded-[8px] hover:bg-white/[0.06] transition-colors duration-200"
    >
      {copied ? (
        <Check className="w-4 h-4 text-[#A3A3A3]" />
      ) : (
        <Copy className="w-4 h-4 text-[#737373]" />
      )}
    </button>
  );
}

export function CLISection() {
  return (
    <section id="cli" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute inset-0 grid-pattern opacity-20" />
      <div className="absolute top-0 left-0 w-[600px] h-[600px] bg-white/[0.01] blur-[120px]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-16"
        >
          <h2 className="text-[36px] sm:text-[48px] font-bold mb-4 tracking-[-0.02em]">
            <span className="text-white">CLI First</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[560px] mx-auto">
            Fast, keyboard-driven, and scriptable. The Ink-based CLI is your
            primary interface to Helion.
          </p>
        </motion.div>

        <div className="grid lg:grid-cols-2 gap-8">
          <motion.div
            initial={{ opacity: 0, x: -16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3"
          >
            {commands.map((cmd, i) => (
              <motion.div
                key={cmd.label}
                initial={{ opacity: 0, x: -16 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: i * 0.04, ease: [0.22, 1, 0.36, 1] }}
                className="flex items-center gap-4 p-4 rounded-[16px] glass glass-hover transition-colors duration-300 group"
              >
                <div className="w-8 h-8 rounded-[10px] bg-white/[0.06] border border-white/[0.08] flex items-center justify-center flex-shrink-0">
                  <Terminal className="w-4 h-4 text-[#A3A3A3]" />
                </div>
                <div className="flex-1 min-w-0">
                  <span className="text-[14px] font-medium text-white block mb-0.5">
                    {cmd.label}
                  </span>
                  <code className="text-[12px] text-[#A3A3A3] font-mono truncate block">
                    {cmd.command}
                  </code>
                </div>
                <CopyButton text={cmd.command} />
              </motion.div>
            ))}
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="rounded-[24px] overflow-hidden border border-white/[0.08] bg-[#0B0B0B] glow-floating">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.06] bg-[#111111]">
                <div className="flex items-center gap-2">
                  <div className="flex gap-2">
                    <div className="w-3 h-3 rounded-full bg-[#737373]" />
                    <div className="w-3 h-3 rounded-full bg-[#525252]" />
                    <div className="w-3 h-3 rounded-full bg-[#404040]" />
                  </div>
                  <span className="text-[12px] text-[#737373] ml-3 font-mono">
                    programmatic-usage.ts
                  </span>
                </div>
                <CopyButton text={codeExample} />
              </div>
              <pre className="p-5 text-[13px] font-mono leading-relaxed overflow-x-auto">
                <code className="text-[#A3A3A3]">{codeExample}</code>
              </pre>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
