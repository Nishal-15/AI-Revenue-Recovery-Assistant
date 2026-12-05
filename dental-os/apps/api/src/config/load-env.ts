import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Local development convenience: load the monorepo-root `.env` (or one next to
 * the process). Variables already set in the environment win, so production
 * (ECS task definitions + Secrets Manager) is never affected.
 */
for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}
