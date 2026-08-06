import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

export type WebSearchServerOptions = {
  name?: string;
  version?: string;
  fetcher?: typeof fetch;
  userAgent?: string;
  maxResults?: number;
  /** Timeout for the fetch call. Defaults to 10s. */
  fetchTimeoutMs?: number;
};

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
};

export type WebSearchProvider = (query: string, max: number) => Promise<SearchResult[]>;

const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

export function duckDuckGoProvider(
  fetcher: typeof fetch = globalThis.fetch,
  fetchTimeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): WebSearchProvider {
  return async (query, max) => {
    const url = new URL('https://html.duckduckgo.com/html/');
    url.searchParams.set('q', query);
    const res = await fetcher(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'helion-mcp-web-search/0.1.0',
      },
      body: `q=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(fetchTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(
        `duckduckgo returned ${res.status}: ${await res.text().catch(() => '<no body>')}`,
      );
    }
    const html = await res.text();
    return parseDuckDuckGo(html, max);
  };
}

export function parseDuckDuckGo(html: string, max: number): SearchResult[] {
  const results: SearchResult[] = [];
  // DDG classes can carry extra tokens (e.g. `class="result__a result__a--title"`),
  // so match the token inside the class attribute rather than the exact string.
  const re =
    /<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  for (;;) {
    const m = re.exec(html);
    if (m === null) break;
    const urlRaw = m[1] ?? '';
    const titleRaw = m[2] ?? '';
    const snippetRaw = m[3] ?? '';
    const url = unescapeHtml(urlRaw);
    if (!url.startsWith('http')) continue;
    results.push({
      url,
      title: stripTags(titleRaw).trim(),
      snippet: stripTags(snippetRaw).trim(),
    });
    if (results.length >= max) break;
  }
  return results;
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, '');
}

export function createWebSearchServer(options: WebSearchServerOptions = {}): McpServer {
  const provider: WebSearchProvider = duckDuckGoProvider(options.fetcher, options.fetchTimeoutMs);
  const maxResults = options.maxResults ?? 10;
  const server = new McpServer(
    {
      name: options.name ?? 'helion-mcp-web-search',
      version: options.version ?? '0.1.0',
    },
    { capabilities: { tools: {} } },
  );

  server.tool(
    'web_search',
    'Search the web using DuckDuckGo. Returns up to N results with title, URL, and snippet.',
    {
      query: z.string().describe('Search query'),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(maxResults)
        .describe('Maximum results (1-20)'),
    },
    async ({ query, max_results }) => {
      const results = await provider(query, max_results);
      if (results.length === 0) {
        return { content: [{ type: 'text' as const, text: `(no results for "${query}")` }] };
      }
      const text = results
        .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`)
        .join('\n\n');
      return { content: [{ type: 'text' as const, text }] };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createWebSearchServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv[1]?.endsWith('index.ts')) {
  void main();
}
