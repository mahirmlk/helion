import { links } from '@/lib/product';

export function FAQSection() {
  return (
    <section id="faq" className="wrap grid">
      <h2>
        Before you <em>start.</em>
      </h2>
      <dl>
        <dt>Do I need a Helion account?</dt>
        <dd>No. A hosted model may require its own account and API key.</dd>
        <dt>Does using Helion cost money?</dt>
        <dd>
          Helion is MIT-licensed. Model providers may charge for usage, and local inference uses
          your own hardware.
        </dd>
        <dt>Can I use the terminal without Desktop?</dt>
        <dd>
          Yes. The CLI runs independently. <a href={links.quick}>CLI quick start</a>
        </dd>
        <dt>What happens if a tool needs approval?</dt>
        <dd>
          Review the proposed action and its scope before deciding whether to allow it.{' '}
          <a href={links.permissions}>Permissions guide</a>
        </dd>
      </dl>
    </section>
  );
}
