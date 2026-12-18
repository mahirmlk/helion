import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import { clampLimit, runArray, validateUrl } from './run.js';

const YOUTUBE_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
];
const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

export const YoutubeTranscriptParameters: JSONSchema = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'YouTube video URL' },
    lang: {
      type: 'string',
      default: 'en',
      description: 'Preferred subtitle language code (e.g. en, zh, ja)',
    },
  },
  required: ['url'],
  additionalProperties: false,
};

export const YoutubeSearchParameters: JSONSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Search query' },
    limit: { type: 'integer', default: 5, description: 'Max results' },
  },
  required: ['query'],
  additionalProperties: false,
};

export function createYoutubeTranscriptTool(): Tool {
  return {
    name: 'youtube_transcript',
    description:
      'Extract subtitles/transcript from a YouTube video. Returns the full text of available subtitles. No API key needed.',
    parameters: YoutubeTranscriptParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const { url, lang = 'en' } = args as { url: string; lang?: string };
      validateUrl(url, YOUTUBE_HOSTS);
      if (!LANG_RE.test(lang)) {
        return errorResult(`[error] invalid subtitle language code: ${JSON.stringify(lang)}`);
      }
      const result = await runArray(
        'yt-dlp',
        [
          '--write-sub',
          '--write-auto-sub',
          '--sub-lang',
          lang,
          '--skip-download',
          '--sub-format',
          'vtt',
          '-o',
          '-',
          url,
        ],
        {
          cwd: process.cwd(),
          timeoutMs: 30_000,
          maxOutputBytes: 200_000,
          signal: toolCtx.abortSignal,
        },
      );
      if (result.exitCode !== 0 || !result.stdout.trim()) {
        const meta = await runArray('yt-dlp', ['--dump-json', url], {
          cwd: process.cwd(),
          timeoutMs: 15_000,
          maxOutputBytes: 50_000,
          signal: toolCtx.abortSignal,
        });
        if (meta.exitCode === 0 && meta.stdout) {
          try {
            const data = JSON.parse(meta.stdout) as {
              title?: string;
              channel?: string;
              duration?: number;
              description?: string;
            };
            const desc = data.description || 'No description available';
            return textResult(
              `[No subtitles found]\n\nTitle: ${data.title}\nChannel: ${data.channel}\nDuration: ${data.duration}s\nDescription:\n${desc.slice(0, 3000)}`,
            );
          } catch {
            return errorResult(`[error] Could not extract transcript: ${result.stderr}`);
          }
        }
        return errorResult(
          '[error] yt-dlp not available or video not accessible. Install with: pip install yt-dlp',
        );
      }
      return textResult(cleanVtt(result.stdout));
    },
  };
}

export function createYoutubeSearchTool(): Tool {
  return {
    name: 'youtube_search',
    description:
      'Search YouTube for videos. Returns titles, URLs, and descriptions. No API key needed.',
    parameters: YoutubeSearchParameters,
    tags: ['network', 'read-only'],
    execute: async (args, toolCtx) => {
      const { query, limit = 5 } = args as { query: string; limit?: number };
      const count = clampLimit(limit, 5, 100);
      const result = await runArray(
        'yt-dlp',
        [`ytsearch${count}:${query}`, '--flat-playlist', '--dump-json'],
        {
          cwd: process.cwd(),
          timeoutMs: 20_000,
          maxOutputBytes: 100_000,
          signal: toolCtx.abortSignal,
        },
      );
      if (result.exitCode !== 0) {
        return errorResult(`[error] YouTube search failed: ${result.stderr}`);
      }
      const lines = result.stdout
        .split('\n')
        .filter((l) => l.trim())
        .slice(0, count);
      const results: string[] = [];
      for (const line of lines) {
        try {
          const data = JSON.parse(line) as {
            title?: string;
            id?: string;
            channel?: string;
            duration?: number;
            description?: string;
          };
          results.push(
            `**${data.title}**\nURL: https://youtube.com/watch?v=${data.id}\nChannel: ${data.channel}\nDuration: ${data.duration}s\n${data.description?.slice(0, 200) || ''}\n`,
          );
        } catch {
          // skip malformed lines
        }
      }
      return textResult(results.join('\n---\n') || '[no results]');
    },
  };
}

function cleanVtt(vtt: string): string {
  const lines = vtt.split('\n');
  const textLines: string[] = [];
  let prev = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed.startsWith('WEBVTT') ||
      trimmed.startsWith('Kind:') ||
      trimmed.startsWith('Language:') ||
      /^\d{2}:\d{2}/.test(trimmed) ||
      /^-->/.test(trimmed) ||
      /^\d+$/.test(trimmed)
    ) {
      continue;
    }
    const clean = trimmed.replace(/<[^>]+>/g, '');
    if (clean && clean !== prev) {
      textLines.push(clean);
      prev = clean;
    }
  }
  return textLines.join('\n');
}
