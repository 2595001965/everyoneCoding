export class GitFailure extends Error {
  constructor(readonly code: 'UNAVAILABLE' | 'CANCELLED', message: string) { super(message); }
}
export function gitFailure(code: 'UNAVAILABLE' | 'CANCELLED', _path: string, message: string): never { throw new GitFailure(code, message); }
