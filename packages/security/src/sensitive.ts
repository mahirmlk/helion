// Files that hold secrets.
//
// These are excluded from the default retrieval index and are treated as
// sensitive by the permission engine: reading one is never a silent,
// default-allowed operation.
//
// The list is deliberately conservative — it names *file shapes* that
// conventionally hold credentials, not "anything that looks secret". A
// pattern that is too broad would block ordinary work.

export const SENSITIVE_FILE_PATTERNS: readonly string[] = [
  // Environment files. The committed templates are not secrets.
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  '!.env.dist',
  // Keys and certificates.
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  // Package-manager and network credentials.
  '.npmrc',
  '.pypirc',
  '.netrc',
  '_netrc',
  '.htpasswd',
  // Credential stores.
  'credentials',
  'credentials.json',
  'credentials.yml',
  'credentials.yaml',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml',
  '*.secret',
  'service-account*.json',
];

/** Patterns that are explicitly allowed even though a broader rule matches. */
const SENSITIVE_EXCEPTIONS: readonly string[] = [
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
];

function globToRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*' && pattern[i + 1] === '*') {
      i += 1;
      re += '.*';
    } else if (c === '*') {
      re += '[^/\\\\]*';
    } else if (c === '?') {
      re += '[^/\\\\]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

const MATCHERS = SENSITIVE_FILE_PATTERNS.filter((p) => !p.startsWith('!')).map((p) => ({
  pattern: p,
  re: globToRegExp(p),
}));

const EXCEPTIONS = SENSITIVE_EXCEPTIONS.map((p) => globToRegExp(p));

/**
 * True when the path conventionally holds a secret.
 *
 * `relPath` is the path relative to the project root, with forward
 * slashes. The file name is matched against the patterns, so a secret in a
 * subdirectory is caught too.
 */
export function isSensitivePath(relPath: string): boolean {
  if (relPath.length === 0) return false;
  const normalized = relPath.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
  const base = normalized.split('/').pop() ?? normalized;
  if (EXCEPTIONS.some((re) => re.test(base))) return false;
  return MATCHERS.some(({ re }) => re.test(base));
}
