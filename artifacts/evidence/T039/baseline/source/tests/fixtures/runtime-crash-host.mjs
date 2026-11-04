import { readFileSync } from 'node:fs';
import { JobRunner } from '../../packages/runtime/dist/index.js';
const { database, policy, spec } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const runner = new JobRunner(database, policy); const plan = runner.prepare(spec);
runner.subscribe('crash-evidence', spec.scope, event => { if (event.kind === 'log') console.log('PERSISTED_LOG:' + event.payload.text); });
runner.submit(spec, runner.authorize(spec, plan.digest));
await runner.settled(spec.jobId); await runner.close();
