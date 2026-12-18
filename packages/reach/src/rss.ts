import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import { clampLimit, runArray, validateUrl } from './run.js';

export const RssReadParameters: JSONSchema = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'RSS or Atom feed URL' },
    limit: { type: 'integer', default: 10, description: 'Max entries to return' },
  },
  required: ['url'],
  additionalProperties: false,
};

export function createRssReadTool(): Tool {
  return {
    name: 'rss_read',
    description:
      'Read an RSS or Atom feed and return the latest entries. Works with any RSS/Atom URL including blogs, news sites, podcasts, and GitHub releases.',
    parameters: RssReadParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const { url, limit = 10 } = args as { url: string; limit?: number };
      validateUrl(url);
      const count = clampLimit(limit, 10, 100);
      const result = await runArray('curl', ['-sL', '--max-time', '15', url], {
        cwd: process.cwd(),
        timeoutMs: 15_000,
        maxOutputBytes: 500_000,
        signal: toolCtx.abortSignal,
      });
      if (result.exitCode !== 0 || !result.stdout.trim()) {
        return errorResult(`[error] Failed to fetch RSS feed: ${result.stderr}`);
      }
      return textResult(parseRssXml(result.stdout, count));
    },
  };
}

function parseRssXml(xml: string, limit: number): string {
  const entries: string[] = [];

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;

  const items = [...xml.matchAll(itemRegex), ...xml.matchAll(entryRegex)];

  for (const match of items.slice(0, limit)) {
    const content = match[1] ?? '';
    const title = extractTag(content, 'title');
    const link = extractLink(content);
    const pubDate =
      extractTag(content, 'pubDate') ||
      extractTag(content, 'published') ||
      extractTag(content, 'updated');
    const description = stripHtml(
      extractTag(content, 'description') ||
        extractTag(content, 'summary') ||
        extractTag(content, 'content'),
    );

    const parts: string[] = [];
    if (title) parts.push(`**${title}**`);
    if (link) parts.push(`URL: ${link}`);
    if (pubDate) parts.push(`Date: ${pubDate}`);
    if (description) parts.push(description.slice(0, 500));
    if (parts.length > 0) entries.push(parts.join('\n'));
  }

  return entries.join('\n\n---\n\n') || '[no entries found in feed]';
}

function extractTag(xml: string, tag: string): string {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return (m?.[1] ?? '').trim();
}

function extractLink(xml: string): string {
  const href = /<link[^>]*href=["']([^"']+)["']/i.exec(xml);
  if (href?.[1]) return href[1];
  const tag = extractTag(xml, 'link');
  return tag;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
