// The fuzzers of a module, which its own configuration leaves out: run from the module's folder.
export default { test: { include: ['tests/fuzz/**/*.test.js'], environment: 'node', testTimeout: 900000, hookTimeout: 900000, fileParallelism: false } };
