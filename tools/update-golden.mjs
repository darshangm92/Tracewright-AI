// Rewrites tests/golden/* by running the unit tests with UPDATE_GOLDEN=1 (cross-platform).
import { spawnSync } from 'node:child_process';

const r = spawnSync(process.execPath, ['--test', 'tests/**/*.test.js'], { stdio: 'inherit', env: { ...process.env, UPDATE_GOLDEN: '1' } });
process.exit(r.status ?? 1);
