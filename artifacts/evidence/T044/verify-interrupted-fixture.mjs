import { readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
const directory='artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/native-gui-2026-10-26T15-22-34-165Z',fixture=JSON.parse(await readFile('artifacts/evidence/T044/current-scope-native-2026-10-26T14-26-06-222Z/installed-fixture.json')),before=JSON.parse(await readFile(directory+'/original-logical-data.json'));
const hash=value=>createHash('sha256').update(value).digest('hex'),db=new DatabaseSync(fixture.userData+'/storage/everyonecode.sqlite',{readOnly:true});
try{
 const rows=db.prepare('SELECT json FROM entries WHERE kind IN (?,?) ORDER BY identity,scope,kind,stable_id').all('project','memory').map(row=>JSON.parse(row.json));
 if(hash(JSON.stringify(rows))!==before.entityHash)throw Error('Protected project/memory differs; preserve current data without resetting it');
 const snapshots=db.prepare('SELECT id,json FROM snapshots ORDER BY id').all();for(const row of snapshots)if(before.snapshots.find(snapshot=>snapshot.id===row.id)?.payloadHash!==hash(row.json))throw Error('Protected snapshot differs; preserve current data');
 await writeFile(directory+'/interrupted-preservation.json',JSON.stringify({recordedAt:new Date().toISOString(),result:'passed',protectedEntityHash:before.entityHash,snapshotIds:snapshots.map(row=>row.id),originalDataNotReseeded:true,normalExit:'not_verified',nativeUi:'not_run',updateDispatched:false,
 reason:'No UI input was sent; lock-screen screenshot retained and controller timed out. Native PID later absent and session clean=false. Termination cause is not asserted.',
 nextCommand:'node artifacts/evidence/T044/windows-gui-handoff.mjs '+directory,prerequisite:'User unlocks desktop, then reobserve the unique returned installed window before app input',publication:'not_run'},null,2)+'\n');
 console.log('Original project, memory and full snapshot payload hashes remain unchanged');
}finally{db.close();}
