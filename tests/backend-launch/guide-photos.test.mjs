import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {handleGuidePhotos} from '../../lib/guide-photos/handler.mjs';

const key='a'.repeat(64),id='20000000-0000-4000-8000-000000000001';
const env={NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fixture',
 RMG_GUIDE_PHOTOS_ENABLED:'true',RMG_GUIDE_PHOTO_KEY:key,RMG_CLAIMS_ENABLED:'true',RMG_WA_CLAIMS_ENABLED:'true',RMG_WA_GUIDE_PHOTOS_ENABLED:'true'};
const original=await sharp({create:{width:40,height:30,channels:3,background:'#dca'}})
 .jpeg().withExif({IFD0:{Artist:'PRIVATE GUIDE'}}).toBuffer();
function request(method,fields,token,headers={},body) {
  return new Request('http://127.0.0.1/api/guide-photos?'+new URLSearchParams(fields),{
    method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...headers},body});
}
const source={jurisdiction:'OR',sourceId:'OG.0000001'},wa={jurisdiction:'WA',sourceId:'wa-021'};
const accepted={'Content-Type':'image/jpeg','X-Photo-Permission':'public-v1'};
test('fresh authorization and claim check precede sanitization; only derivative and permission reach the write RPC',async()=>{
 let saved,calls=[];
 const db=(_url,anon,options)=>{assert.equal(anon,'fixture');return {
   auth:{getUser:async token=>{calls.push('auth');assert.equal(token,'owner');return {data:{user:{email_confirmed_at:'now'}}}}},
   rpc:async(name,args)=>{
    calls.push(args.p_action??'read');
    if(name==='rmg_read_guide_photos_v1'){assert.deepEqual(options.global.headers,{});return {data:args.p_id?saved.toString('base64'):[{id,slot:0}]}}
    assert.equal(name,'rmg_manage_guide_photo_v1');assert.equal(options.global.headers.Authorization,'Bearer owner');
    if(args.p_action==='owner')return {data:true};
    assert.equal(args.p_key,key);assert.equal(args.p_rights,true);assert.equal(args.p_slot,0);assert.equal(args.p_id,id);
    assert.equal(args.p_webp.slice(0,2),'\\x');saved=Buffer.from(args.p_webp.slice(2),'hex');return {data:{id}};
   }}};
 const response=await handleGuidePhotos(request('PUT',{...source,id,slot:'0'},'owner',accepted,original),db,env);
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{id});assert.deepEqual(calls,['auth','owner','publish']);
 assert.equal((await sharp(saved).metadata()).format,'webp');assert.ok(!saved.includes(Buffer.from('PRIVATE GUIDE')));
 const read=await handleGuidePhotos(request('GET',{...source,id},'untrusted'),db,env);
 assert.match(read.headers.get('cache-control'),/no-store/);assert.equal(read.headers.get('content-type'),'image/webp');
 assert.deepEqual(Buffer.from(await read.arrayBuffer()),saved);
 const list=await handleGuidePhotos(request('GET',source),db,env);assert.deepEqual(await list.json(),[{id,slot:0}]);
});
test('no provider request for missing auth, feature, WA gate, forged version or unbounded slot; wrong owner cannot submit bytes',async()=>{
 const args={...source,id,slot:'1'};
 const never=()=>{throw Error('provider called')};
 assert.equal((await handleGuidePhotos(request('PUT',args),never,env)).status,401);
 assert.equal((await handleGuidePhotos(request('GET',wa),never,{...env,RMG_WA_CLAIMS_ENABLED:'false'})).status,404);
 assert.equal((await handleGuidePhotos(request('GET',wa),never,{...env,RMG_WA_GUIDE_PHOTOS_ENABLED:undefined},()=>key)).status,404);
 assert.equal((await handleGuidePhotos(request('GET',{...wa,sourceId:'wa-021@claim:forged'}),never,env,()=>key)).status,404);
 assert.equal((await handleGuidePhotos(request('GET',source),never,{...env,RMG_GUIDE_PHOTOS_ENABLED:'false'})).status,404);
 assert.equal((await handleGuidePhotos(request('PUT',{...args,slot:9},'owner'),never,env)).status,400);
 const calls=[];
 const db=()=>({auth:{getUser:async()=>({data:{user:{email_confirmed_at:'now'}}})},rpc:async(name,args)=>{
  calls.push(args.p_action);return {error:{code:'42501'}}}});
 assert.equal((await handleGuidePhotos(request('PUT',args,'other',accepted,original),db,env)).status,403);
 assert.deepEqual(calls,['owner']);
 assert.equal((await handleGuidePhotos(request('PUT',args,'owner',{'Content-Type':'image/jpeg'},original),db,env)).status,400);
});
test('WA resolves server-pinned version, queue state bound reaches database, reports use allowlisted reasons', async()=>{
 const calls=[];
 const db=()=>({auth:{getUser:async()=>({data:{user:{email_confirmed_at:'verified'}}})},
  rpc:async(name,args)=>{calls.push(args);return {data:[]}}});
 assert.equal((await handleGuidePhotos(request('GET',wa),db,env,()=>key)).status,200);
 assert.equal(calls.at(-1).p_source_id,'wa-021@claim:'+key);
 await handleGuidePhotos(request('POST',{action:'queue'},'moderator'),db,{...env,RMG_WA_CLAIMS_ENABLED:'false'});
 assert.deepEqual(calls.at(-1),{p_jurisdiction:'OR',p_action:'queue'});
 await handleGuidePhotos(request('POST',{action:'queue'},'moderator'),db,{...env,RMG_WA_GUIDE_PHOTOS_ENABLED:undefined});
 assert.deepEqual(calls.at(-1),{p_jurisdiction:'OR',p_action:'queue'});
 assert.equal((await handleGuidePhotos(request('POST',{...source,id,action:'report',reason:'free text'},'user'),db,env)).status,400);
});
test('patch 23a: a published national card uses its card id like an Oregon registration; unknown or malformed ids never reach the database',async()=>{
 const us={jurisdiction:'US',sourceId:'al-sea-hunter'},cards=new Map([['al-sea-hunter','/alabama/al-sea-hunter']]);
 const calls=[];
 const db=()=>({auth:{getUser:async()=>({data:{user:{email_confirmed_at:'now'}}})},
  rpc:async(name,args)=>{calls.push([name,args]);return {data:args.p_action==='owner'?true:[]}}});
 assert.deepEqual(await (await handleGuidePhotos(request('GET',us),db,env,undefined,cards)).json(),[]);
 assert.deepEqual(calls.at(-1),['rmg_read_guide_photos_v1',{p_jurisdiction:'US',p_source_id:'al-sea-hunter',p_id:null}]);
 const never=()=>{throw Error('provider called')};
 assert.equal((await handleGuidePhotos(request('GET',{...us,sourceId:'zz-not-a-card'}),never,env,undefined,cards)).status,404);
 assert.equal((await handleGuidePhotos(request('GET',us),never,env)).status,404);
 assert.equal((await handleGuidePhotos(request('GET',{...us,sourceId:'OG.0000001'}),never,env,undefined,cards)).status,400);
 assert.equal((await handleGuidePhotos(request('PUT',{...us,id,slot:'0'},'owner',{'Content-Type':'image/jpeg'},original),db,env,undefined,cards)).status,400);
});
