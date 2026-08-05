"use client";

import { Terminal, Github, Twitter } from "lucide-react";
import Link from "next/link";

const footerLinks = {
  Product: [
    { label: "Features", href: "#features" },
    { label: "Architecture", href: "#architecture" },
    { label: "Providers", href: "#providers" },
    { label: "CLI", href: "#cli" },
    { label: "Desktop", href: "#" },
  ],
  Resources: [
    { label: "Documentation", href: "#docs" },
    { label: "API Reference", href: "#" },
    { label: "Examples", href: "#" },
    { label: "Blog", href: "#" },
    { label: "Changelog", href: "#" },
  ],
  Community: [
    { label: "GitHub", href: "https://github.com/helion-ai/helion" },
    { label: "Discord", href: "#" },
    { label: "Twitter", href: "#" },
    { label: "Contributing", href: "#" },
    { label: "Code of Conduct", href: "#" },
  ],
  Legal: [
    { label: "MIT License", href: "#" },
    { label: "Privacy Policy", href: "#" },
    { label: "Terms of Service", href: "#" },
  ],
};

export function Footer() {
  return (
    <footer className="relative border-t border-white/[0.06] bg-[#050505]">
      <div className="max-w-[1440px] mx-auto px-6 py-16">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8 mb-12">
          <div className="col-span-2 md:col-span-1">
            <Link href="/" className="flex items-center gap-2.5 mb-4">
              <div className="w-8 h-8 rounded-[10px] bg-white flex items-center justify-center">
                <Terminal className="w-4 h-4 text-black" />
              </div>
              <span className="text-[15px] font-semibold text-white">
                Helion
              </span>
            </Link>
            <p className="text-[13px] text-[#737373] mb-4 leading-relaxed">
              Open-source AI coding agent for cloud and local models.
            </p>
            <div className="flex items-center gap-2">
              <Link
                href="https://github.com/helion-ai/helion"
                target="_blank"
                className="p-2 rounded-[8px] hover:bg-white/[0.06] text-[#737373] hover:text-white transition-colors duration-200"
              >
                <Github className="w-4 h-4" />
              </Link>
              <Link
                href="#"
                className="p-2 rounded-[8px] hover:bg-white/[0.06] text-[#737373] hover:text-white transition-colors duration-200"
              >
                <Twitter className="w-4 h-4" />
              </Link>
            </div>
          </div>

          {Object.entries(footerLinks).map(([category, links]) => (
            <div key={category}>
              <h3 className="text-[13px] font-semibold text-white mb-4 uppercase tracking-wider">
                {category}
              </h3>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-[13px] text-[#737373] hover:text-white transition-colors duration-200"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="pt-8 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-[13px] text-[#737373]">
            © 2026 Helion. MIT License.
          </p>
          <p className="text-[13px] text-[#737373]">
            Built with TypeScript, Bun, and Tauri.
          </p>
        </div>
      </div>
    </footer>
  );
}
