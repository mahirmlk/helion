const providers = ['Anthropic', 'OpenAI', 'Groq', 'Ollama', 'LM Studio', 'vLLM'];

export function ProvidersSection() {
  return (
    <section className="providers" id="providers" aria-label="Supported providers" tabIndex={0}>
      <div className="marquee">
        {[false, true].map((copy) => (
          <ul key={String(copy)} aria-hidden={copy || undefined}>
            {providers.map((name) => {
              const icon = name.toLowerCase().replace(' ', '');
              return (
                <li key={name}>
                  <i aria-hidden style={{ maskImage: `url(/icons/${icon}.svg)` }} />
                  {name}
                </li>
              );
            })}
          </ul>
        ))}
      </div>
    </section>
  );
}
