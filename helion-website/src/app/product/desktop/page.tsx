import { Navigation } from "@/components/navigation";
import { Footer } from "@/components/footer";
import { ArrowRight, Layers, Code2, Terminal, Settings } from "lucide-react";
import Link from "next/link";

const features = [
  {
    icon: Layers,
    title: "Three-Pane Layout",
    description: "Sidebar, chat, and editor — all in one window. Resizable panels, your way.",
  },
  {
    icon: Code2,
    title: "Built-in Editor",
    description: "Monaco-powered code editor with full IntelliSense. No context switching.",
  },
  {
    icon: Terminal,
    title: "Live Agent Chat",
    description: "Talk to the agent in real-time. See tool calls, file diffs, and thinking as they happen.",
  },
  {
    icon: Settings,
    title: "File Tree",
    description: "Browse your project. The agent reads and writes files — you watch it work.",
  },
  {
    icon: Layers,
    title: "Permission Modal",
    description: "Approve or deny every tool call. Full control over what the agent touches.",
  },
];

const screenshots = [
  {
    title: "Chat Pane",
    description: "Natural conversation with the agent. Tool calls, thinking, and responses stream in real-time.",
  },
  {
    title: "Editor Pane",
    description: "See every file change as it happens. Monaco editor with full language support.",
  },
  {
    title: "File Tree",
    description: "Navigate your project. The agent shows which files it reads and writes.",
  },
];

export default function DesktopPage() {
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
              Product / Desktop
            </p>
            <h1
              className="text-[48px] sm:text-[64px] lg:text-[72px] font-bold tracking-[-0.02em] leading-[1] mb-8 text-white"
              style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
            >
              Desktop App.
              <br />
              Native AI IDE.
            </h1>
            <p
              className="text-[18px] text-[#A3A3A3] max-w-[560px] mb-12 leading-relaxed"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              A native desktop application built with Tauri. Three-pane layout
              with chat, editor, and file tree — all powered by the same agent
              core as the CLI.
            </p>

            <div className="flex flex-col sm:flex-row items-start gap-4">
              <Link
                href="#download"
                className="flex items-center gap-2 px-6 py-3 rounded-[6px] bg-white text-[#050505] font-medium text-[13px] tracking-[0.08em] uppercase hover:bg-white/90 transition-all duration-200"
              >
                Download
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
          <div className="grid lg:grid-cols-2 gap-16 items-start">
            <div>
              <h2
                className="text-[36px] font-bold mb-4 tracking-[-0.02em] text-white"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                Three-Pane Layout
              </h2>
              <p
                className="text-[15px] text-[#737373] mb-10 max-w-[400px] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                Everything you need in one window. Resizable panels, drag to rearrange.
              </p>

              <div className="space-y-3">
                {screenshots.map((item) => (
                  <div
                    key={item.title}
                    className="p-5 rounded-[12px] border border-white/[0.06] bg-white/[0.02]"
                  >
                    <h3
                      className="text-[14px] font-medium text-white mb-1"
                      style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                    >
                      {item.title}
                    </h3>
                    <p
                      className="text-[13px] text-[#737373] leading-relaxed"
                      style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                    >
                      {item.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[16px] overflow-hidden border border-white/[0.08] bg-[#0B0B0B]">
              <div className="flex items-center gap-3 px-5 py-3 border-b border-white/[0.06] bg-[#111111]">
                <div className="flex gap-2">
                  <div className="w-3 h-3 rounded-full bg-[#737373]" />
                  <div className="w-3 h-3 rounded-full bg-[#525252]" />
                  <div className="w-3 h-3 rounded-full bg-[#404040]" />
                </div>
                <span
                  className="text-[12px] text-[#737373] font-mono"
                  style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                >
                  Helion Desktop
                </span>
              </div>
              <div className="aspect-[4/3] flex items-center justify-center bg-[#0B0B0B] p-8">
                <div className="w-full h-full rounded-[8px] border border-white/[0.06] bg-white/[0.02] flex items-center justify-center">
                  <span
                    className="text-[13px] text-[#525252]"
                    style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
                  >
                    [Screenshot placeholder]
                  </span>
                </div>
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
            Features
          </h2>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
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

      <section className="py-[120px] border-t border-white/[0.06]">
        <div className="max-w-[1440px] mx-auto px-6">
          <div className="grid md:grid-cols-3 gap-6">
            <div className="p-6 rounded-[16px] border border-white/[0.06] bg-white/[0.02]">
              <h3
                className="text-[24px] font-bold text-white mb-2"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                Tauri 2
              </h3>
              <p
                className="text-[13px] text-[#737373] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                Native performance. Small binary. Rust backend with React frontend.
              </p>
            </div>
            <div className="p-6 rounded-[16px] border border-white/[0.06] bg-white/[0.02]">
              <h3
                className="text-[24px] font-bold text-white mb-2"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                ~15MB
              </h3>
              <p
                className="text-[13px] text-[#737373] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                Tiny footprint. No Electron bloat. Starts in under 500ms.
              </p>
            </div>
            <div className="p-6 rounded-[16px] border border-white/[0.06] bg-white/[0.02]">
              <h3
                className="text-[24px] font-bold text-white mb-2"
                style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
              >
                Cross-Platform
              </h3>
              <p
                className="text-[13px] text-[#737373] leading-relaxed"
                style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
              >
                macOS, Linux, and Windows. Same agent core, same experience.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="download" className="py-[120px] border-t border-white/[0.06]">
        <div className="max-w-[800px] mx-auto px-6 text-center">
          <h2
            className="text-[40px] font-bold mb-6 tracking-[-0.02em] text-white"
            style={{ fontFamily: "var(--font-geist-sans), system-ui, -apple-system, sans-serif" }}
          >
            Download Desktop
          </h2>
          <p
            className="text-[15px] text-[#737373] mb-10 max-w-[480px] mx-auto leading-relaxed"
            style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
          >
            Available for macOS, Linux, and Windows. Free and open source.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              href="#"
              className="px-8 py-3 rounded-[6px] bg-white text-[#050505] font-medium text-[13px] tracking-[0.08em] uppercase hover:bg-white/90 transition-all duration-200"
            >
              macOS (Apple Silicon)
            </Link>
            <Link
              href="#"
              className="px-8 py-3 rounded-[6px] border border-white/[0.12] text-[#A3A3A3] hover:text-white hover:border-white/[0.2] transition-all duration-200 text-[13px] tracking-[0.08em] uppercase"
            >
              Linux
            </Link>
            <Link
              href="#"
              className="px-8 py-3 rounded-[6px] border border-white/[0.12] text-[#A3A3A3] hover:text-white hover:border-white/[0.2] transition-all duration-200 text-[13px] tracking-[0.08em] uppercase"
            >
              Windows
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
