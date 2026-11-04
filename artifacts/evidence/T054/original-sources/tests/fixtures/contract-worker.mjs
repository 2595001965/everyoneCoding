import { parentPort } from 'node:worker_threads';
import { toContractError } from '../../packages/contracts/dist/index.js';
import { executeInspectionCommand } from '../../packages/domain/dist/index.js';
parentPort.on('message', input => {
  try { parentPort.postMessage(executeInspectionCommand(input)); }
  catch (error) { parentPort.postMessage(toContractError(error)); }
});
