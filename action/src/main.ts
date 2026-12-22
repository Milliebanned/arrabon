import * as core from '@actions/core';
import { run } from './run';

run().catch((e: unknown) => {
  core.setFailed(e instanceof Error ? e.message : String(e));
});
