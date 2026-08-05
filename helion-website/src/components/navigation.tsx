"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X, Terminal } from "lucide-react";
import Link from "next/link";

const productLinks = [
  {
    label: "CLI",
    href: "/product/cli",
    description: "Keyboard-driven terminal interface",
  },
  {
    label: "Desktop App",
    href: "/product/desktop",
    description: "Native IDE with AI agent built in",
  },
];

export function Navigation() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const productRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (productRef.current && !productRef.current.contains(e.target as Node)) {
        setProductOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <motion.nav
      initial={{ y: -72 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className={`fixed top-0 left-0 right-0 z-50 h-[72px] transition-all duration-300 ${
        scrolled
          ? "bg-[#050505]/80 backdrop-blur-xl border-b border-white/[0.06]"
          : "bg-transparent border-b border-transparent"
      }`}
    >
      <div className="max-w-[1440px] mx-auto px-6 h-full">
        <div className="flex items-center justify-between h-full">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-8 h-8 rounded-[10px] bg-white flex items-center justify-center">
              <Terminal className="w-4 h-4 text-[#050505]" />
            </div>
            <span className="text-[15px] font-semibold tracking-tight text-white">
              Helion
            </span>
          </Link>

          <div className="hidden md:flex items-center gap-8">
            <div className="relative" ref={productRef}>
              <button
                onClick={() => setProductOpen(!productOpen)}
                className="flex items-center gap-1.5 text-[12px] font-medium tracking-[0.12em] uppercase text-[#A3A3A3] hover:text-white transition-colors duration-200"
              >
                Product
                <svg
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${productOpen ? "rotate-180" : ""}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              <AnimatePresence>
                {productOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.96 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute top-full left-0 mt-3 w-[280px] rounded-[12px] bg-[#111111] border border-white/[0.08] p-2 shadow-2xl"
                  >
                    {productLinks.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setProductOpen(false)}
                        className="flex flex-col gap-0.5 rounded-[8px] px-3 py-3 hover:bg-white/[0.05] transition-colors duration-200"
                      >
                        <span className="text-[13px] font-medium text-white">
                          {link.label}
                        </span>
                        <span className="text-[12px] text-[#737373]">
                          {link.description}
                        </span>
                      </Link>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Link
              href="/#features"
              className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#A3A3A3] hover:text-white transition-colors duration-200"
            >
              Features
            </Link>

            <Link
              href="/#docs"
              className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#A3A3A3] hover:text-white transition-colors duration-200"
            >
              Docs
            </Link>

            <Link
              href="/#get-started"
              className="px-5 py-2 text-[12px] font-medium tracking-[0.12em] uppercase rounded-[6px] bg-white text-[#050505] hover:bg-white/90 transition-all duration-200"
            >
              Download
            </Link>
          </div>

          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="md:hidden p-2 text-[#A3A3A3] hover:text-white transition-colors"
          >
            {mobileOpen ? (
              <X className="w-5 h-5" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="md:hidden bg-[#050505]/95 backdrop-blur-xl border-b border-white/[0.06]"
          >
            <div className="px-6 py-6 space-y-4">
              <div className="space-y-1">
                <p className="text-[11px] font-medium tracking-[0.12em] uppercase text-[#737373] mb-2">
                  Product
                </p>
                {productLinks.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    className="block text-[14px] text-[#A3A3A3] hover:text-white transition-colors py-1.5 pl-3"
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
              <div className="pt-4 border-t border-white/[0.06] space-y-3">
                <Link
                  href="/#features"
                  onClick={() => setMobileOpen(false)}
                  className="block text-[12px] font-medium tracking-[0.12em] uppercase text-[#A3A3A3] hover:text-white transition-colors py-1"
                >
                  Features
                </Link>
                <Link
                  href="/#docs"
                  onClick={() => setMobileOpen(false)}
                  className="block text-[12px] font-medium tracking-[0.12em] uppercase text-[#A3A3A3] hover:text-white transition-colors py-1"
                >
                  Docs
                </Link>
              </div>
              <div className="pt-4 border-t border-white/[0.06]">
                <Link
                  href="/#get-started"
                  onClick={() => setMobileOpen(false)}
                  className="block px-4 py-2.5 text-[12px] font-medium tracking-[0.12em] uppercase rounded-[6px] bg-white text-[#050505] text-center"
                >
                  Download
                </Link>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.nav>
  );
}
