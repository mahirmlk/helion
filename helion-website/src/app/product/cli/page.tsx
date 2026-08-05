import { Navigation } from "@/components/navigation";
import { Footer } from "@/components/footer";
import { Terminal, Copy, Check, ArrowRight, Zap, Shield, Cpu, Layers } from "lucide-react";
import Link from "next/link";

const commands = [
  {
    label: "Interactive Session",
    command: "helion",
    description: "Start a full interactive coding session with your default model.",
  },
  {
    label: "One-Shot Run",
    command: 'helion run -p "summarize src/"',
    description: "Run a single prompt and exit. Great for scripting.",
  },
  {
    label: "Use Local Model",
    command: "helion --model=qwen2.5-coder:7b",
    description: "Point Helion at any Ollama model on your machine.",
  },
  {
    label: "Resume Session",
    command: "helion resume <session-id>",
    description: "Pick up exactly where you left off.",
  },
  {
    label: "Add Provider",
    command: "helion providers add anthropic",
    description: "Register a new cloud or local provider.",
  },
  {
    label: "Health Check",
    command: "helion doctor",
    description: "Verify all providers and tools are working.",
  },
];

const features = [
  {
    icon: Zap,
    title: "Fast Startup",
    description: "Cold start in under 200ms. No Electron, no browser — just a terminal.",
  },
  {
    icon: Shield,
    title: "Permission Engine",
    description: "Three-layer security: path jail, static rules, and interactive prompts.",
  },
  {
    icon: Cpu,
    title: "Local Models",
    description: "Works with Ollama, vLLM, and LM Studio out of the box.",
  },
  {
    icon: Layers,
    title: "Session Journal",
    description: "Every file mutation is journaled. Undo, redo, and resume sessions.",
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

export default function CLIPage() {
  return (
    <main className="min-h-screen bg-[#050505]">
      <Navigation />

      <section className="relative pt-[72px] pb-[120px] overflow-hidden">
        <div className="absolute inset-0 noise-bg" />
        <div className="absolute inset-0 grid-pattern opacity-30" />

        <div className="relative z-10 max-w-[1440px] mx-auto px-6 pt-24">
          <div className="max-w-[720px]">
            <p
              className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#737373] mb-6"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              Product / CLI
            </p>
            <h1
              className="text-[48px] sm:text-[64px] lg:text-[72px] font-bold tracking-[-0.02em] leading-[1] mb-8 text-white"
              style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
            >
              CLI First.
              <br />
              Keyboard Driven.
            </h1>
            <p
              className="text-[18px] text-[#A3A3A3] max-w-[560px] mb-12 leading-relaxed"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              Fast, scriptable, and built for developers who live in the terminal.
              The Ink-based CLI is your primary interface to Helion.
            </p>

            <div className="flex flex-col sm:flex-row items-start gap-4">
              <Link
                href="#install"
                className="flex items-center gap-2 px-6 py-3 rounded-[6px] bg-white text-[#050505] font-medium text-[13px] tracking-[0.08em] uppercase hover:bg-white/90 transition-all duration-200"
              >
                Install Now
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="https://github.com/helion-ai/helion"
                target="_blank"
                className="flex items-center gap-2 px-6 py-3 rounded-[6px] border border-white/[0.12] text-[#A3A3A3] hover:text-white hover:border-white/[0.2] transition-all duration-200 text-[13px] tracking-[0.08em] uppercase"
              >
                View Source
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="py-[120px] border-t border-white/[0.06]">
        <div className="max-w-[1440px] mx-auto px-6">
          <div className="grid lg:grid-cols-2 gap-16">
            <div>
              <h2
                className="text-[36px] font-bold mb-4 tracking-[-0.02em] text-white"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                Commands
              </h2>
              <p
                className="text-[15px] text-[#737373] mb-10 max-w-[400px] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                Everything you need, from interactive sessions to one-shot scripts.
              </p>

              <div className="space-y-3">
                {commands.map((cmd) => (
                  <div
                    key={cmd.label}
                    className="flex items-start gap-4 p-4 rounded-[12px] border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.04] transition-colors duration-200 group"
                  >
                    <div className="w-8 h-8 rounded-[8px] bg-white/[0.06] border border-white/[0.08] flex items-center justify-center flex-shrink-0 mt-0.5">
                      <Terminal className="w-4 h-4 text-[#737373]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span
                        className="text-[14px] font-medium text-white block mb-1"
                        style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                      >
                        {cmd.label}
                      </span>
                      <code
                        className="text-[13px] text-[#A3A3A3] font-mono block mb-1"
                        style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                      >
                        {cmd.command}
                      </code>
                      <span
                        className="text-[12px] text-[#525252] block"
                        style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                      >
                        {cmd.description}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h2
                className="text-[36px] font-bold mb-4 tracking-[-0.02em] text-white"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                Programmatic Usage
              </h2>
              <p
                className="text-[15px] text-[#737373] mb-10 max-w-[400px] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                Use Helion as a library in your own TypeScript projects.
              </p>

              <div className="rounded-[16px] overflow-hidden border border-white/[0.08] bg-[#0B0B0B]">
                <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06] bg-[#111111]">
                  <div className="flex items-center gap-3">
                    <div className="flex gap-2">
                      <div className="w-3 h-3 rounded-full bg-[#737373]" />
                      <div className="w-3 h-3 rounded-full bg-[#525252]" />
                      <div className="w-3 h-3 rounded-full bg-[#404040]" />
                    </div>
                    <span
                      className="text-[12px] text-[#737373] font-mono"
                      style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                    >
                      programmatic-usage.ts
                    </span>
                  </div>
                </div>
                <pre className="p-5 text-[13px] leading-relaxed overflow-x-auto">
                  <code
                    className="text-[#A3A3A3]"
                    style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                  >
                    {codeExample}
                  </code>
                </pre>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="py-[120px] border-t border-white/[0.06]">
        <div className="max-w-[1440px] mx-auto px-6">
          <h2
            className="text-[36px] font-bold mb-12 tracking-[-0.02em] text-white"
            style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
          >
            Why CLI
          </h2>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            {features.map((feature) => (
              <div
                key={feature.title}
                className="p-6 rounded-[16px] border border-white/[0.06] bg-white/[0.02]"
              >
                <div className="w-10 h-10 rounded-[10px] bg-white/[0.06] border border-white/[0.08] flex items-center justify-center mb-5">
                  <feature.icon className="w-5 h-5 text-[#A3A3A3]" />
                </div>
                <h3
                  className="text-[15px] font-semibold mb-2 text-white"
                  style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                >
                  {feature.title}
                </h3>
                <p
                  className="text-[13px] text-[#737373] leading-[1.6]"
                  style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                >
                  {feature.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="install" className="py-[120px] border-t border-white/[0.06]">
        <div className="max-w-[800px] mx-auto px-6 text-center">
          <h2
            className="text-[40px] font-bold mb-6 tracking-[-0.02em] text-white"
            style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
          >
            Install the CLI
          </h2>
          <p
            className="text-[15px] text-[#737373] mb-10 max-w-[480px] mx-auto leading-relaxed"
            style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
          >
            Available via Homebrew, Scoop, or npm. Works on macOS, Linux, and Windows.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <code
              className="px-6 py-3 rounded-[8px] bg-[#111111] text-[#A3A3A3] text-[14px] border border-white/[0.06]"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              brew install helion-ai/tap/helion
            </code>
            <code
              className="px-6 py-3 rounded-[8px] bg-[#111111] text-[#A3A3A3] text-[14px] border border-white/[0.06]"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              scoop install helion
            </code>
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
