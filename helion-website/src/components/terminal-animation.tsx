"use client";

import { useEffect, useState, useRef } from "react";

const terminalLines = [
  { type: "command", text: "$ helion" },
  { type: "system", text: "[session] ready · claude-sonnet-4-5" },
  { type: "user", text: "> Set up this project with TypeScript, ESLint, and Vitest" },
  { type: "thinking", text: "[thinking] Analyzing project structure..." },
  { type: "assistant", text: "I'll initialize the project with strict TypeScript," },
  { type: "assistant", text: "Biome for linting, and Vitest for testing." },
  { type: "tool", text: "[tool] write package.json" },
  { type: "tool", text: "[tool] write tsconfig.json" },
  { type: "tool", text: "[tool] write src/index.ts" },
  { type: "tool", text: "[tool] write tests/index.test.ts" },
  { type: "tool", text: "[tool] bash npm test" },
  { type: "success", text: "[test] 4/4 passing ✓" },
  { type: "system", text: "[done] Project scaffolded. Ready to build." },
];

export function TerminalAnimation() {
  const [visibleLines, setVisibleLines] = useState<number>(0);
  const [currentText, setCurrentText] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const currentLine = terminalLines[visibleLines];
  const isTyping =
    visibleLines < terminalLines.length &&
    (currentLine?.type === "command" || currentLine?.type === "user");

  useEffect(() => {
    if (visibleLines >= terminalLines.length) {
      const resetTimer = setTimeout(() => {
        setVisibleLines(0);
        setCurrentText("");
      }, 4000);
      return () => clearTimeout(resetTimer);
    }

    const line = terminalLines[visibleLines];
    if (!line) return;

    if (line.type === "command" || line.type === "user") {
      let charIndex = 0;
      const typeInterval = setInterval(() => {
        if (charIndex <= line.text.length) {
          setCurrentText(line.text.slice(0, charIndex));
          charIndex++;
        } else {
          clearInterval(typeInterval);
          setCurrentText("");
          setVisibleLines((prev) => prev + 1);
        }
      }, 25);
      return () => clearInterval(typeInterval);
    } else {
      const timer = setTimeout(() => {
        setVisibleLines((prev) => prev + 1);
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [visibleLines]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [visibleLines, currentText]);

  const getLineColor = (type: string) => {
    switch (type) {
      case "command":
        return "text-white";
      case "user":
        return "text-white";
      case "system":
        return "text-[#525252]";
      case "thinking":
        return "text-[#737373]";
      case "assistant":
        return "text-[#A3A3A3]";
      case "tool":
        return "text-[#737373]";
      case "success":
        return "text-[#A3A3A3]";
      default:
        return "text-[#A3A3A3]";
    }
  };

  return (
    <div className="relative w-full">
      <div className="absolute -inset-6 bg-white/[0.015] blur-3xl rounded-[40px]" />
      <div
        className="relative overflow-hidden border border-white/[0.08] bg-[#0A0A0A]"
        style={{ borderRadius: "16px" }}
      >
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-white/[0.06] bg-[#161616]">
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-full bg-[#FF5F56]" />
            <div className="w-3 h-3 rounded-full bg-[#FFBD2E]" />
            <div className="w-3 h-3 rounded-full bg-[#27C93F]" />
          </div>
          <div className="flex-1 text-center">
            <span
              className="text-[12px] text-[#525252]"
              style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
            >
              helion — zsh
            </span>
          </div>
        </div>
        <div
          ref={containerRef}
          className="p-5 text-[12px] leading-[1.9] h-[380px] overflow-y-auto scrollbar-hide"
          style={{ fontFamily: "var(--font-berkeley-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}
        >
          {terminalLines.slice(0, visibleLines).map((line, i) => (
            <div key={i} className="py-px">
              <span className={getLineColor(line.type)}>{line.text}</span>
            </div>
          ))}
          {visibleLines < terminalLines.length && (
            <div className="py-px">
              <span className={getLineColor(terminalLines[visibleLines]?.type || "")}>
                {currentText}
              </span>
              {isTyping && (
                <span className="terminal-cursor text-white">▋</span>
              )}
            </div>
          )}
          {visibleLines >= terminalLines.length && (
            <div className="py-px">
              <span className="text-white">$ </span>
              <span className="terminal-cursor text-white">▋</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
