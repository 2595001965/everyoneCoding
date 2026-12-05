import { AsyncLocalStorage } from 'node:async_hooks';

export interface ProbeRecorder {
  at<T>(key: string, thunk: () => T): T;
  decision(key: string, value: boolean): void;
}

const recording = new AsyncLocalStorage<ProbeRecorder>();

export function runWithProbeRecorder<T>(recorder: ProbeRecorder, run: () => T): T {
  return recording.run(recorder, run);
}

export function at<T>(key: string, thunk: () => T): T {
  const recorder = recording.getStore();
  return recorder ? recorder.at(key, thunk) : thunk();
}

export function decision<T extends boolean>(key: string, value: T): T {
  recording.getStore()?.decision(key, value);
  return value;
}
