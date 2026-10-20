// Stub for Ink's optional `react-devtools-core` peer dependency.
//
// Ink imports this package only when `process.env.DEV === 'true'`, in order to
// attach React DevTools to the terminal renderer. Helion never ships React
// DevTools, and the package is not installed in this repository.
//
// `scripts/lib/build.ts` resolves the `react-devtools-core` specifier to this
// file during `bun build --compile`, so the import can be bundled (and then
// tree-shaken away, because `DEV` is not set) instead of surviving into the
// runtime module registry of the compiled binary.

export function connectToDevTools(): void {
  // No-op: Helion does not ship React DevTools.
}

export default { connectToDevTools };
