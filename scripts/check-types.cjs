#!/usr/bin/env node
// Use the installed compiler and fail CI on any diagnostic or startup failure.
const { spawnSync } = require('node:child_process');

const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit'], {
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
