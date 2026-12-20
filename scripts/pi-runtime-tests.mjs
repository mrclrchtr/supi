// Tests that run Pi's codemode. Pi locates its codemode worker and QuickJS WASM relative to its own
// module files, so these tests need the installed package rather than the pre-bundled copy.
export const piRuntimeTests = [
  "packages/*/__tests__/integration/*codemode*.test.ts",
  "packages/supi-agent-runtime/__tests__/integration/auxiliary-model-authority.test.ts",
  "packages/supi-review/__tests__/integration/discovery-tools.test.ts",
];
