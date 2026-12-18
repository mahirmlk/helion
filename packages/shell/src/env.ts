const SECRET_SUFFIXES = [
  '_API_KEY',
  '_SECRET',
  '_TOKEN',
  '_PASSWORD',
  '_PASSWD',
  '_PASSPHRASE',
  '_ACCESS_KEY',
  '_SECRET_KEY',
] as const;

const KNOWN_SECRET_NAMES = new Set([
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'LITELLM_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'HF_TOKEN',
  'HUGGINGFACE_TOKEN',
  'DEEPSEEK_API_KEY',
]);

const HOST_SECURITY_ENV_NAMES = new Set([
  'HELION_SANDBOX',
  'HELION_UNSAFE_WINDOWS_SHELL',
  'HELION_SANDBOX_HELPER',
  'HELION_ALLOW_NETWORK',
  'HELION_ALLOW_BIN',
  'HELION_POLICY_FILE',
  'HELION_TRUST_PROJECT_MCP_SHA256',
  'HELION_TRUST_PROJECT_PERMISSIONS_SHA256',
  'HELION_TRUST_PROJECT_PERMISSION_DECISIONS_SHA256',
]);

/**
 * Returns true when the (case-insensitive) name looks like a secret: a known
 * provider key, a `_API_KEY`/`_TOKEN`/... suffix, or contains `PRIVATE_KEY` or
 * `PASSPHRASE`.
 */
export function isSecretEnvVar(name: string): boolean {
  const upper = name.toUpperCase();
  if (KNOWN_SECRET_NAMES.has(upper)) return true;
  if (upper.includes('PRIVATE_KEY') || upper.includes('PASSPHRASE')) return true;
  return SECRET_SUFFIXES.some((s) => upper.endsWith(s));
}

/**
 * Returns a copy of `env` without credential-shaped values or Helion host
 * security controls. Names in `keep` are restored from the original. The
 * input is never mutated.
 */
export function sanitizeChildEnv(
  env: Readonly<Record<string, string | undefined>>,
  keep?: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || HOST_SECURITY_ENV_NAMES.has(key.toUpperCase())) continue;
    if (!isSecretEnvVar(key)) out[key] = value;
  }
  for (const key of keep ?? []) {
    if (env[key] !== undefined) out[key] = env[key]!;
  }
  return out;
}
