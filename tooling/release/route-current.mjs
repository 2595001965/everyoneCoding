// Compatibility entrypoints share one current scope. Legacy manifests may only
// be requested explicitly through verify-task --historical for non-Apple tasks.
export async function routeCurrentVerification(task) {
  if (process.env.EVERYONECODE_HISTORICAL_VERIFICATION === '1') {
    if (['T029','T030'].includes(task)) throw Error('Apple execution remains suspended; historical evidence is read-only');
    return;
  }
  const args=process.argv.slice(2).filter(arg=>arg!=='--'&&arg!==task);
  const {verifyRelease}=await import('../verify-release.mjs');
  await verifyRelease([task,...args,...(!args.some(arg=>arg.startsWith('--check=')||arg==='--run-local')?['--run-local']:[])]);
  process.exit(process.exitCode??0);
}
