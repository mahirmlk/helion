import type { JSONSchema, Tool } from '@helion/agent-core';
import { exec } from '@helion/shell';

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
    execute: async (args) => {
      const { url, lang = 'en' } = args as { url: string; lang?: string };
      const result = await exec(
        `yt-dlp --write-sub --write-auto-sub --sub-lang "${lang}" --skip-download --sub-format vtt -o - "${url}" 2>/dev/null | head -500`,
        { cwd: process.cwd(), timeoutMs: 30_000, maxOutputBytes: 200_000 },
      );
      if (result.exitCode !== 0 || !result.stdout.trim()) {
        const meta = await exec(`yt-dlp --dump-json "${url}" 2>/dev/null`, {
          cwd: process.cwd(),
          timeoutMs: 15_000,
          maxOutputBytes: 50_000,
        });
        if (meta.exitCode === 0 && meta.stdout) {
          try {
            const data = JSON.parse(meta.stdout);
            const desc = data.description || 'No description available';
            return `[No subtitles found]\n\nTitle: ${data.title}\nChannel: ${data.channel}\nDuration: ${data.duration}s\nDescription:\n${desc.slice(0, 3000)}`;
          } catch {
            return `[error] Could not extract transcript: ${result.stderr}`;
          }
        }
        return '[error] yt-dlp not available or video not accessible. Install with: pip install yt-dlp';
      }
      return cleanVtt(result.stdout);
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
    execute: async (args) => {
      const { query, limit = 5 } = args as { query: string; limit?: number };
      const result = await exec(
        `yt-dlp "ytsearch${limit}:${query}" --flat-playlist --dump-json 2>/dev/null`,
        { cwd: process.cwd(), timeoutMs: 20_000, maxOutputBytes: 100_000 },
      );
      if (result.exitCode !== 0) {
        return `[error] YouTube search failed: ${result.stderr}`;
      }
      const lines = result.stdout
        .split('\n')
        .filter((l) => l.trim())
        .slice(0, limit);
      const results: string[] = [];
      for (const line of lines) {
        try {
          const data = JSON.parse(line);
          results.push(
            `**${data.title}**\nURL: https://youtube.com/watch?v=${data.id}\nChannel: ${data.channel}\nDuration: ${data.duration}s\n${data.description?.slice(0, 200) || ''}\n`,
          );
        } catch {
          // skip malformed lines
        }
      }
      return results.join('\n---\n') || '[no results]';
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
