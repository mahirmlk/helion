export function scrollIntoViewRespectingMotion(
  element: Element,
  block: ScrollLogicalPosition = 'start',
): void {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) {
    element.scrollIntoView({ block });
    return;
  }
  element.scrollIntoView({ block, behavior: 'smooth' });
}
