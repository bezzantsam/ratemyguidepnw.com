import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {prepareCatchPhoto,maxUploadBytes,maxPhotoBytes} from '../../lib/catch-photo/image.mjs';
import {handleCatchPhoto} from '../../lib/catch-photo/handler.mjs';
import {handleLaunch} from '../../lib/backend-launch/handler.mjs';

const review='10000000-0000-4000-8000-000000000001',photo='20000000-0000-4000-8000-000000000002';
const env={RMG_LAUNCH_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:1',NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture',RMG_CATCH_PHOTO_KEY:'a'.repeat(64)};
const source={jurisdiction:'OR',sourceId:'OG.0000001'};
const jpeg=await sharp({create:{width:2100,height:900,channels:3,background:'#541'}})
  .jpeg().withMetadata({orientation:6}).withExifMerge({IFD0:{Artist:'PRIVATE_FISHER'},IFD3:{
    GPSLatitudeRef:'N',GPSLatitude:'45/1 0/1 0/1',GPSLongitudeRef:'W',GPSLongitude:'123/1 0/1 0/1'}}).toBuffer();
function request(method,{body,token,type='image/jpeg',previous=null,sourceOverride={},headers={}}={}) {
  const search=new URLSearchParams({...source,...sourceOverride,review});
  if(previous)search.set('photo',previous);
  return new Request('http://127.0.0.1/api/catch-photo?'+search,{method,headers:{'Content-Type':type,...(token?{Authorization:'Bearer '+token}:{}),...headers},body});
}
test('re-encodes and orients JPEG, strips GPS, EXIF, ICC, XMP and author markers, bounds dimensions and bytes',async()=>{
  const original=await sharp(jpeg).metadata();
  assert.equal(original.orientation,6);assert.ok(original.exif.includes(Buffer.from('PRIVATE_FISHER')));
  assert.ok(original.exif.includes(Buffer.from([37,136])),'GPSInfo tag is present in input');
  const image=await prepareCatchPhoto(jpeg,'image/jpeg'),meta=await sharp(image).metadata();
  assert.equal(meta.format,'webp');assert.equal(meta.height,1200);assert.equal(meta.width,514);
  for(const key of ['exif','xmp','icc','iptc','orientation'])assert.equal(meta[key],undefined,key);
  assert.ok(!image.includes(Buffer.from('PRIVATE_FISHER')));assert.ok(image.length<=maxPhotoBytes);
  for(const [format,type] of [['png','image/png'],['webp','image/webp']]){
    const raw=await sharp(jpeg).toFormat(format).toBuffer();
    assert.equal((await sharp(await prepareCatchPhoto(raw,type)).metadata()).format,'webp');
  }
});
test('rejects over-budget pixels, oversized or truncated bytes, active or mismatched formats and animation',async()=>{
  const oversize=await sharp({create:{width:8000,height:5000,channels:3,background:'#fff'}}).png().toBuffer();
  const frames=Buffer.concat([Buffer.alloc(16*16*3,120),Buffer.alloc(16*16*3,50)]);
  const animation=await sharp(frames,{raw:{width:16,height:32,pageHeight:16,channels:3}}).webp({delay:[100,100]}).toBuffer();
  for(const [data,type] of [[oversize,'image/png'],[animation,'image/webp'],[jpeg,'image/png'],
    [Buffer.alloc(maxUploadBytes+1),'image/jpeg'],[jpeg.subarray(0,60),'image/jpeg'],[Buffer.from('<svg/>'),'image/jpeg']])
    await assert.rejects(prepareCatchPhoto(data,type));
});
test('authenticated owner upload, public download and owner removal carry only bounded derivative data',async()=>{
  let stored=null;const calls=[];
  const factory=(_url,key,options)=>{
    assert.equal(key,'fixture');
    return {auth:{getUser:async(token)=>{assert.equal(token,'owner');return {data:{user:{email_confirmed_at:'now'}}}}},rpc:async(name,args)=>{
      calls.push(name);
      if(name==='rmg_own_review_for_guide')return {data:{id:review,status:'published'}};
      if(name==='rmg_set_catch_photo_v1'){
        assert.equal(options.global.headers.Authorization,'Bearer owner');assert.equal(args.p_review_id,review);
        if(args.p_webp){assert.equal(args.p_processor_key,env.RMG_CATCH_PHOTO_KEY);assert.equal(args.p_webp.slice(0,2),'\\x');
          stored=Buffer.from(args.p_webp.slice(2),'hex');return {data:{photoId:photo}}}
        assert.equal(args.p_previous,photo);assert.equal(args.p_processor_key,null);stored=null;return {data:{photoId:null}};
      }
      assert.equal(name,'rmg_public_catch_photo_v1');assert.deepEqual(options.global.headers,{});
      return {data:stored?.toString('base64')};
    }};
  };
  const put=await handleCatchPhoto(request('PUT',{token:'owner',body:jpeg}),factory,env);
  assert.deepEqual(await put.json(),{photoId:photo});assert.ok(!stored.equals(jpeg));assert.equal((await sharp(stored).metadata()).exif,undefined);
  const read=await handleCatchPhoto(request('POST',{token:'ignore-on-public-read',previous:photo}),factory,env);
  assert.equal(read.headers.get('Content-Type'),'image/webp');assert.match(read.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(Buffer.from(await read.arrayBuffer()),stored);
  const removed=await handleCatchPhoto(request('DELETE',{token:'owner',previous:photo}),factory,env);
  assert.deepEqual(await removed.json(),{photoId:null});
  assert.equal((await handleCatchPhoto(request('POST',{previous:photo}),factory,env)).status,404);
  assert.equal(calls.filter(name=>name==='rmg_set_catch_photo_v1').length,2);
});
test('denies wrong accounts, disabled targets, pending or hidden reviews, oversized uploads, and anonymous writes',async()=>{
  let status='published',ownId=review,verified=true,writeCount=0;
  const factory=()=>({auth:{getUser:async()=>({data:{user:{email_confirmed_at:verified?'now':null}}})},
    rpc:async(name)=>{if(name==='rmg_own_review_for_guide')return {data:{id:ownId,status}};writeCount++;throw Error()}});
  const put=()=>request('PUT',{token:'fixture',body:jpeg});
  assert.equal((await handleCatchPhoto(request('PUT',{body:jpeg}),factory,env)).status,401);
  assert.equal((await handleCatchPhoto(put(),factory,{...env,RMG_CATCH_PHOTO_KEY:undefined})).status,404);
  assert.equal((await handleCatchPhoto(request('PUT',{token:'fixture',body:jpeg,sourceOverride:{jurisdiction:'WA',sourceId:'wa-999'}}),factory,env)).status,404);
  for(status of ['pending','removed','rejected'])assert.equal((await handleCatchPhoto(put(),factory,env)).status,404);
  status='published';ownId=photo;assert.equal((await handleCatchPhoto(put(),factory,env)).status,404);
  ownId=review;verified=false;assert.equal((await handleCatchPhoto(put(),factory,env)).status,401);verified=true;
  assert.equal((await handleCatchPhoto(request('PUT',{token:'ok',body:Buffer.alloc(maxUploadBytes+1)}),factory,env)).status,413);
  assert.equal((await handleCatchPhoto(request('PUT',{token:'ok',body:'not a photo'}),factory,env)).status,422);
  assert.equal(writeCount,0);
});
test('photo IDs are a separate projection and a delayed photo schema never takes down other public review fields',async()=>{
  const row={id:review,body:null,trip_features:{version:1}};
  for(const scenario of ['enabled','disabled','missing']){
    const tables=[];
    const factory=()=>({rpc:async(name)=>({data:name==='rmg_review_summary'?{count:1,averageQuality:5}:'guide'}),
      from(name){tables.push(name);return {
        select(cols){assert.doesNotMatch(cols,/webp|author_id/);return this},eq(){return this},order(){return this},
        limit:async()=>({data:[row]}),in:async(column,ids)=>{
          assert.equal(column,'review_id');assert.deepEqual(ids,[review]);
          return scenario==='missing'?{error:{code:'PGRST205'}}:{data:[{review_id:review,photo_id:photo}]};
        }
      }}
    });
    const r=await handleLaunch(new Request('http://127.0.0.1/api/launch',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({operation:'public_reviews',...source})}),factory,{...env,RMG_CATCH_PHOTO_KEY:scenario==='disabled'?undefined:env.RMG_CATCH_PHOTO_KEY});
    const body=await r.json();assert.equal(body.catchPhotosEnabled,scenario==='enabled'||undefined);
    assert.deepEqual(body.reviews,scenario==='enabled'?[{...row,catch_photo_id:photo}]:[row]);
    assert.equal(tables.includes('rmg_public_review_catch_photo_ids_v1'),scenario!=='disabled');
  }
});
