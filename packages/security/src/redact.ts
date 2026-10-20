// Redaction of well-known credential shapes.
//
// The scope is deliberately narrow: only credential *formats* that are
// unambiguous are redacted, because a redaction that mangles ordinary code
// is worse than no redaction at all.
//
// This is a best-effort filter, not a guarantee. It cannot detect a secret
// in a format it does not know, and it cannot detect a secret that has been
// encoded, split, or renamed. Do not rely on it as the only control.

export type RedactionKind =
  | 'openai-style-api-key'
  | 'github-token'
  | 'aws-access-key-id'
  | 'slack-token'
  | 'private-key';

type Rule = {
  kind: RedactionKind;
  re: RegExp;
};

const RULES: readonly Rule[] = [
  // `sk-…` (OpenAI and compatible providers) and `sk-ant-…` (Anthropic).
  { kind: 'openai-style-api-key', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g },
  // GitHub personal access / OAuth / app tokens.
  { kind: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'github-token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  // AWS access key identifiers.
  { kind: 'aws-access-key-id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  // Slack tokens.
  { kind: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
];

/** A PEM private key block, header to footer. */
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

export type RedactionResult = {
  /** The text with the credentials replaced. */
  text: string;
  /** How many credentials were replaced. */
  count: number;
  /** The kinds that were found, without the values. */
  kinds: RedactionKind[];
};

/**
 * Replace well-known credential shapes with a placeholder.
 *
 * The placeholder names the kind of credential so the reader knows
 * something was removed, without revealing any part of the value.
 */
export function redactSecrets(input: string): RedactionResult {
  if (input.length === 0) return { text: input, count: 0, kinds: [] };
  let text = input;
  let count = 0;
  const kinds = new Set<RedactionKind>();

  for (const rule of RULES) {
    text = text.replace(rule.re, () => {
      count += 1;
      kinds.add(rule.kind);
      return `[redacted:${rule.kind}]`;
    });
  }

  text = text.replace(PRIVATE_KEY_BLOCK, () => {
    count += 1;
    kinds.add('private-key');
    return '[redacted:private-key]';
  });

  return { text, count, kinds: [...kinds] };
}
