// This is a user-authorized product boundary, not an environment-detection fallback.
// Resuming Apple work requires an explicit scope revision and a ready environment.
export const CURRENT_RELEASE_SCOPE_ID = 'windows-web-android-v1';
export const ACTIVE_PROJECT_TARGETS = ['web', 'android'] as const;
export const APPLE_PAUSED_REASON = '本次发布暂停 iOS／Apple 功能；已有资料和历史可读取、导出。恢复需用户明确调整范围并具备所需环境。';
export const isReleaseTargetActive = (target: string): target is typeof ACTIVE_PROJECT_TARGETS[number] => ACTIVE_PROJECT_TARGETS.some(active => active === target);
export const appleExecutionPaused = true;

export function appleCommandPaused(name: string, action: string): boolean {
  if (!appleExecutionPaused) return false;
  if (name === 'ios.execute') return action !== 'read';
  // Query, cancellation and artifact recovery remain available for historical work.
  if (name === 'builds.execute') return action === 'submit' || action === 'probe';
  return false;
}
