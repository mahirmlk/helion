export function mergeSummary(prev: string | null, next: string): string {
  if (!prev) return next;
  return `${prev}\n\n--- More recent ---\n${next}`;
}
