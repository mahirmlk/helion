export class OpenAIProviderNotImplemented extends Error {
  constructor() {
    super(
      'createOpenAIProvider() is a legacy stub. Use OpenAICompatProvider from @helion/provider-openai instead. ' +
        'See docs/archived-plans/03-phase-2-local-models.md for the design.',
    );
    this.name = 'OpenAIProviderNotImplemented';
  }
}

export function createOpenAIProvider(): never {
  throw new OpenAIProviderNotImplemented();
}
