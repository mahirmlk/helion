/**
 * Tool output truncation.
 *
 * One bad tool call (a `cat` of a huge file, a noisy `npm test`) must never be
 * allowed to permanently blow up the context window. `limitToolOutput` enforces
 * a hard token budget per tool result and, when exceeded, truncates the middle
 * and appends a marker that tells the model how to fetch the rest on demand.
 */

export type ToolOutputLimitOptions = {
  /** Hard token budget for any single tool result. Default 2000. `0` disables. */
  maxTokens?: number;
  /** Token counter; when omitted a fast `ceil(chars / 4)` heuristic is used. */
  countTokens?: (text: string) => number | Promise<number>;
  /** Fraction of the kept budget reserved for the head. Default 0.4. */
  headRatio?: number;
};

export type LimitedToolResult = {
  content: string;
  truncated: boolean;
  omittedTokens: number;
  omittedLines: number;
};

const CHARS_PER_TOKEN = 4;

export async function limitToolOutput(
  output: string,
  opts: ToolOutputLimitOptions = {},
): Promise<LimitedToolResult> {
  const maxTokens = opts.maxTokens ?? 2000;
  if (maxTokens <= 0) {
    return { content: output, truncated: false, omittedTokens: 0, omittedLines: 0 };
  }

  // Fast path: clearly under budget, skip the token count entirely.
  if (output.length <= maxTokens * CHARS_PER_TOKEN) {
    return { content: output, truncated: false, omittedTokens: 0, omittedLines: 0 };
  }

  const estimate = opts.countTokens
    ? await opts.countTokens(output)
    : Math.ceil(output.length / CHARS_PER_TOKEN);
  if (estimate <= maxTokens) {
    return { content: output, truncated: false, omittedTokens: 0, omittedLines: 0 };
  }

  const omittedTokens = estimate - maxTokens;
  const headRatio = opts.headRatio ?? 0.4;
  const keptChars = Math.max(1, Math.floor(maxTokens * CHARS_PER_TOKEN));
  const headChars = Math.floor(keptChars * headRatio);
  const tailChars = Math.max(1, keptChars - headChars);
  const startTail = Math.max(headChars, output.length - tailChars);

  const headText = output.slice(0, headChars);
  const tailText = output.slice(startTail);
  const omittedLines = Math.max(1, countLines(output, headChars, startTail));
  const marker = `\n...[${omittedLines} lines / ${omittedTokens} tokens truncated]...\nUse the 'read' tool with specific line numbers if you need to see more.\n`;

  return {
    content: `${headText}${marker}${tailText}`,
    truncated: true,
    omittedTokens,
    omittedLines,
  };
}

function countLines(output: string, from: number, to: number): number {
  let lines = 0;
  for (let i = Math.max(0, from); i < Math.min(to, output.length); i++) {
    if (output.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}
