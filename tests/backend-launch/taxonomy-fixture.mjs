import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const candidates='supabase/review-candidates/';

export function applyInstalledSqlPatches(sql,name,signature) {
 const migration=readFileSync(candidates+name,'utf8');
 const patches=[...migration.matchAll(/\('([^']+)',\s+\$prior\$([\s\S]*?)\$prior\$,\s+\$next\$([\s\S]*?)\$next\$\)/g)]
  .filter(([,target])=>target===signature);
 assert.ok(patches.length);
 for(const [,,prior,next] of patches){
  assert.equal(sql.split(prior).length,2);
  sql=sql.replace(prior,next);
 }
 return sql;
}

export function installedTaxonomySql(file, signature, {boatElectronics=false,tripEquipment=false,rodHolderModels=false}={}) {
 let sql=readFileSync(candidates+file,'utf8');
 const migrations=['trip-discovery-shrimping-dory-v1.sql'];
 if(boatElectronics)migrations.push('trip-discovery-boat-electronics-v1.sql');
 if(tripEquipment)migrations.push('trip-discovery-equipment-first-timers-v1.sql');
 if(rodHolderModels){
  if(signature==='rmg_private.valid_booking_trip_features_v1(jsonb,text)')migrations.push('trip-discovery-captain-unavailable-gear-v1.sql');
  migrations.push('trip-discovery-rod-holder-models-v1.sql');
 }
 for(const name of migrations)sql=applyInstalledSqlPatches(sql,name,signature);
 return sql;
}
