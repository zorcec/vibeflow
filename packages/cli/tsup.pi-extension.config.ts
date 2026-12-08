import { defineConfig } from "tsup";

/**
 * The pi extension bundle — third config, deliberately separate from the CLI
 * bundle (ticket as8xt0al3ek7i9cf2obt5z11).
 *
 * WHY IT CANNOT BE PART OF THE CLI BUNDLE: pi loads an extension by PATH and
 * expects one file it can `import`. The CLI bundle is a chunk graph (a dozen
 * `chunk-*.js` files) produced by `splitting` — a path into that graph is
 * stable only by accident. Here `splitting: false` produces exactly one
 * self-contained ESM file at a fixed location, which is what the
 * `pi.extensions` manifest in package.json points at.
 *
 * `noExternal` inlines everything (including `ws`) so the file runs from any
 * cwd with no install beside it. Measured cost: ~130 KB — the shared package is
 * imported for TYPES only, which is why it does not drag zod in (plan P4: an
 * unguarded value import cost 790 KB).
 */
const DIST = process.env.VIBEFLOW_DIST_DIR || "dist";

export default defineConfig({
  entry: { "vibeflow-pi": "src/pi-extension/index.ts" },
  format: ["esm"],
  platform: "node",
  target: "node20",
  outDir: `${DIST}/extensions`,
  clean: false,
  splitting: false,
  sourcemap: false,
  dts: false,
  noExternal: [/.*/],
  // Minified on purpose: this file is loaded by pi at session start, never read
  // by a human, and the npm tarball has a size budget that this feature must fit
  // inside rather than push against. Measured: 148.6 KB → ~72 KB.
  minify: true,
  // The extension is ESM and pi imports it as a module; no CJS interop banner.
  shims: false,
});
