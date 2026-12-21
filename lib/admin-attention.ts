// Patch 31: the admin page's "Needs your attention" summary.
// Counts reuse each queue's existing endpoint (first page only); a full page shows as "100+".
import type {SubmissionKind} from './launch-client';

export type AdminQueue=SubmissionKind|'suggestions'|'trips'|'photos'|'websites'|AdminTool;
/** Patch 34: quiet admin tools shown after the queues; never counted and never opened by default. */
export type AdminTool='people'|'confirm';
export type AdminCounts=Partial<Record<AdminQueue,number|null>>;
export type QueueInfo=Readonly<{id:AdminQueue;label:string;anchor:string;cap:number}>;

/** Display order is also the default-selection order: claims first. */
export const ADMIN_QUEUES:readonly QueueInfo[]=[
  {id:'claim',label:'Pending claims',anchor:'claims',cap:100},
  {id:'review',label:'Pending reviews',anchor:'reviews',cap:100},
  {id:'revision',label:'Review edits',anchor:'review-edits',cap:100},
  {id:'report',label:'Flagged reviews',anchor:'flagged-reviews',cap:100},
  {id:'suggestions',label:'Missing-guide suggestions',anchor:'suggestions',cap:100},
  {id:'trips',label:'Guide trip changes',anchor:'trip-changes',cap:50},
  {id:'photos',label:'Photo reports',anchor:'photo-reports',cap:100},
  {id:'websites',label:'New website requests',anchor:'website-requests',cap:100},
];
export const ADMIN_TOOLS:readonly Readonly<{id:AdminTool;label:string;anchor:string}>[]=[
  {id:'people',label:'People',anchor:'people'},
  {id:'confirm',label:'Confirm a profile',anchor:'guide-confirmation'},
];
export const MAIN_QUEUES:readonly SubmissionKind[]=['claim','review','revision','report'];
export const isMainQueue=(queue:AdminQueue|null):queue is SubmissionKind=>queue!==null&&(MAIN_QUEUES as readonly string[]).includes(queue);

/** One click fills the private approval note on a claim. The note itself is optional. */
export const APPROVAL_NOTE_STARTERS=[
  'Confirmed by direct contact with the guide.',
  'Website names the guide and matches the listing.',
] as const;
/** One click rejects a claim with this reason (plus any note typed). */
export const CLAIM_REJECTION_REASONS=[
  'Couldn’t verify you’re this guide — please send a link or document',
  'Duplicate claim',
  'Not a guide listing',
] as const;

/** Patch 36: pending reviews, review edits and guide trip changes also approve in one click.
 * An approval with no note is recorded as this text (the server and the database apply the same default). */
export const DEFAULT_APPROVAL_NOTE='Approved by site admin';
/** One click fills the optional private note on a review or review edit. */
export const REVIEW_NOTE_STARTERS=[
  'Reads as a firsthand account of a real trip.',
  'Checked against the guide’s listing.',
] as const;
/** One click rejects a pending review with this private reason (plus any note typed). */
export const REVIEW_REJECTION_REASONS=[
  'Doesn’t describe a real trip',
  'Personal attack or off-topic',
  'Duplicate review',
] as const;
/** One click rejects a review edit with this private reason (plus any note typed). */
export const REVISION_REJECTION_REASONS=[
  'Doesn’t describe the same trip',
  'Personal attack or off-topic',
  'Duplicate edit',
] as const;
/** One click fills the optional note on a guide's trip changes. */
export const TRIP_NOTE_STARTERS=[
  'Matches the guide’s website.',
  'Confirmed with the guide.',
] as const;
/** One click returns trip changes to the guide with this reason, which the guide sees on their trips page. */
export const TRIP_REJECTION_REASONS=[
  'Couldn’t verify these trip details',
  'Duplicate submission',
  'Trip details are incomplete or unclear',
] as const;

/** The reason sent with a decision: a one-click preset with any typed note appended, or the typed note alone. */
export function decisionReason(preset:string|undefined,note:string):string{
  const typed=note.trim();
  return preset?(typed?`${preset}. ${typed}`:preset):typed;
}
/** Why a decision cannot be sent yet, or null. Approving needs no note; rejecting needs a reason; 500 characters at most. */
export function decisionProblem(approve:boolean,reason:string):string|null{
  if(reason.length>500)return 'Shorten your note so the reason fits in 500 characters.';
  if(!approve&&!reason.trim())return 'Enter a reason before rejecting.';
  return null;
}

export function queueFromHash(hash:string|undefined|null):AdminQueue|null{
  const anchor=(hash??'').replace(/^#/,'');
  return ADMIN_QUEUES.find(queue=>queue.anchor===anchor)?.id??ADMIN_TOOLS.find(tool=>tool.anchor===anchor)?.id??null;
}

/** The first enabled queue with something waiting (claims first); otherwise the first enabled queue. */
export function defaultQueue(enabled:readonly AdminQueue[],counts:AdminCounts):AdminQueue|null{
  const order=ADMIN_QUEUES.map(queue=>queue.id).filter(id=>enabled.includes(id));
  return order.find(id=>(counts[id]??0)>0)??order[0]??null;
}

export function countText(count:number|null|undefined,cap:number):string{
  if(count===undefined)return '…';
  if(count===null)return '?';
  return count>=cap?`${cap}+`:String(count);
}

/** "Nov 26, 2026" in the viewer's own time zone. */
export function submittedDate(iso:string,timeZone?:string):string{
  const time=Date.parse(iso);
  return Number.isFinite(time)?new Date(time).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',...(timeZone?{timeZone}:{})}):'Unknown date';
}

/** "Waiting 3 hours", "Waiting 5 days", "Waiting 2 weeks". */
export function waitingFor(iso:string,now=Date.now()):string{
  const time=Date.parse(iso);
  if(!Number.isFinite(time))return 'Waiting time unknown';
  const minutes=Math.max(0,Math.floor((now-time)/60000));
  const unit=(n:number,word:string)=>`Waiting ${n} ${word}${n===1?'':'s'}`;
  if(minutes<60)return minutes<1?'Just submitted':unit(minutes,'minute');
  const hours=Math.floor(minutes/60);
  if(hours<24)return unit(hours,'hour');
  const days=Math.floor(hours/24);
  return days<14?unit(days,'day'):unit(Math.floor(days/7),'week');
}

/** True when an item has waited long enough to stand out (3 days). */
export const isOverdue=(iso:string,now=Date.now())=>{const time=Date.parse(iso);return Number.isFinite(time)&&now-time>=3*86400000};

type Fetch=(input:string,init?:RequestInit)=>Promise<Response>;
async function post(fetcher:Fetch,url:string,token:string,body?:object){
  const response=await fetcher(url,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
    headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw new Error('unavailable');
  return response.json();
}
const listOf=(value:unknown):unknown[]=>{if(!Array.isArray(value))throw new Error('unavailable');return value};

/** Counts for the self-contained queues, read through their existing admin endpoints. null = unavailable. */
export async function sideQueueCounts(getToken:()=>Promise<string|null|undefined>,
  enabled:{suggestions:boolean;trips:boolean;photos:boolean;websites:boolean},fetcher:Fetch):Promise<AdminCounts>{
  let token:string|null|undefined;
  try{token=await getToken()}catch{token=null}
  const counts:AdminCounts={};
  const jobs:[AdminQueue,boolean,()=>Promise<number>][]=[
    ['suggestions',enabled.suggestions,async()=>listOf((await post(fetcher,'/api/listing-suggestions',token!,{operation:'queue',offset:0,limit:100}))?.items).length],
    ['trips',enabled.trips,async()=>listOf((await post(fetcher,'/api/guide-offerings',token!,{operation:'moderator_list',offset:0,limit:50}))?.items).length],
    ['photos',enabled.photos,async()=>listOf(await post(fetcher,'/api/guide-photos?action=queue',token!)).length],
    ['websites',enabled.websites,async()=>listOf((await post(fetcher,'/api/website-requests',token!,{operation:'queue',offset:0,limit:100}))?.items)
      .filter(item=>(item as {status?:unknown})?.status==='new').length],
  ];
  await Promise.all(jobs.filter(([,on])=>on).map(async([queue,,count])=>{
    if(!token){counts[queue]=null;return}
    try{counts[queue]=await count()}catch{counts[queue]=null}
  }));
  return counts;
}
