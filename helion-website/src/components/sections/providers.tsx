"use client";

import { motion } from "framer-motion";

const providers = [
  {
    name: "Anthropic",
    models: ["Claude 3.5 Sonnet", "Claude 3.5 Haiku", "Claude 3 Opus"],
  },
  {
    name: "OpenAI",
    models: ["GPT-4o", "GPT-4o Mini", "GPT-4 Turbo"],
  },
  {
    name: "Groq",
    models: ["Llama 3.3 70B", "Mixtral 8x7B", "Gemma 2 9B"],
  },
  {
    name: "Ollama",
    models: ["Qwen 2.5 Coder", "CodeLlama", "Mistral 7B"],
  },
  {
    name: "vLLM",
    models: ["Any HF Model", "Custom Models", "Fine-tuned"],
  },
  {
    name: "LM Studio",
    models: ["Local Models", "GGUF Format", "Custom Config"],
  },
  {
    name: "OpenRouter",
    models: ["100+ Models", "Multi-Provider", "Fallbacks"],
  },
  {
    name: "LiteLLM",
    models: ["Proxy Server", "Load Balancing", "Cost Tracking"],
  },
];

export function ProvidersSection() {
  return (
    <section id="providers" className="relative py-[120px] overflow-hidden">
      <div className="absolute inset-0 noise-bg" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1000px] h-[600px] bg-white/[0.01] blur-[160px]" />

      <div className="relative z-10 max-w-[1440px] mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-16"
        >
          <h2 className="text-[36px] sm:text-[48px] font-bold mb-4 tracking-[-0.02em]">
            <span className="text-white">Any Provider</span>
          </h2>
          <p className="text-[18px] text-[#A3A3A3] max-w-[560px] mx-auto">
            Cloud APIs, local servers, or custom endpoints. Helion talks to
            anything with a chat-completions endpoint.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="grid grid-cols-2 md:grid-cols-4 gap-4"
        >
          {providers.map((provider, i) => (
            <motion.div
              key={provider.name}
              initial={{ opacity: 0, scale: 0.95 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 0.4, delay: i * 0.04, ease: [0.22, 1, 0.36, 1] }}
              className="p-5 rounded-[16px] glass glass-hover hover-lift transition-all duration-300"
            >
              <h3 className="font-semibold text-[15px] text-white mb-3">
                {provider.name}
              </h3>
              <div className="space-y-1.5">
                {provider.models.map((model) => (
                  <p key={model} className="text-[12px] text-[#737373]">
                    {model}
                  </p>
                ))}
              </div>
            </motion.div>
          ))}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="mt-12 p-8 rounded-[24px] glass"
        >
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <div>
              <h3 className="text-[18px] font-semibold text-white mb-2">
                Custom Provider Support
              </h3>
              <p className="text-[14px] text-[#A3A3A3] leading-relaxed">
                Point Helion at any OpenAI-compatible endpoint via{" "}
                <code className="text-[#A3A3A3] bg-white/[0.06] px-1.5 py-0.5 rounded-[6px] font-mono text-[13px]">
                  baseURL
                </code>{" "}
                in{" "}
                <code className="text-[#A3A3A3] bg-white/[0.06] px-1.5 py-0.5 rounded-[6px] font-mono text-[13px]">
                  models.yaml
                </code>
                . Add a new protocol by writing a{" "}
                <code className="text-[#A3A3A3] bg-white/[0.06] px-1.5 py-0.5 rounded-[6px] font-mono text-[13px]">
                  ModelProvider
                </code>{" "}
                and registering it.
              </p>
            </div>
            <div className="flex-shrink-0">
              <div className="px-5 py-2.5 rounded-full border border-white/[0.08] bg-white/[0.04] text-[#A3A3A3] text-[13px] font-mono">
                helion providers add custom
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
