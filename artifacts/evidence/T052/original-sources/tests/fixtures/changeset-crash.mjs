import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
const [database, scopeText, journals, id, point, mode = 'apply'] = process.argv.slice(2); const scope = JSON.parse(scopeText);
const runner = new JobRunner(database, { roots: [], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner);
const service = new ChangeSetService(projects, journals, at => { if (at === point) process.exit(73); });
if (mode === 'undo') await service.undo(scope, id); else await service.apply(scope, id, service.view(scope, id).selected);
throw new Error('Crash injection did not run');
