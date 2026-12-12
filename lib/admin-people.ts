// Patch 34: the admin "People" list (rmg_admin_people_v1 through /api/launch operation admin_people).
export type PersonClaim=Readonly<{status:string;guide:string|null;source:string|null;createdAt:string|null}>;
export type Person=Readonly<{
  id:string;email:string|null;createdAt:string;lastSignInAt:string|null;emailConfirmed:boolean;anonymous:boolean;
  reviews:number|null;claims:readonly PersonClaim[]|null;claimedGuide:boolean|null;websiteRequests:number|null;
  savedGuides:number|null;suggestions:number|null;siteAdmin:boolean|null;
}>;
export type PeoplePage=Readonly<{total:number;offset:number;limit:number;people:readonly Person[]}>;

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record=(value:unknown):Record<string,unknown>|null=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const count=(value:unknown)=>Number.isSafeInteger(value)&&(value as number)>=0?value as number:null;
const flag=(value:unknown)=>typeof value==='boolean'?value:null;
const text=(value:unknown)=>typeof value==='string'?value:null;
const time=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;

/** Validates one page from the server. Throws on anything malformed. Only the known fields are kept. */
export function readPeoplePage(value:unknown,offset:number,limit:number):PeoplePage{
  const data=record(value);
  if(!data||data.offset!==offset||data.limit!==limit||!Number.isSafeInteger(data.total)||!Array.isArray(data.people)||data.people.length>limit)
    throw new Error('Invalid people page');
  const seen=new Set<string>();
  const people=data.people.map(entry=>{
    const row=record(entry),createdAt=time(row?.createdAt);
    if(!row||typeof row.id!=='string'||!UUID.test(row.id)||seen.has(row.id)||!createdAt)throw new Error('Invalid person');
    seen.add(row.id);
    const claims=Array.isArray(row.claims)?row.claims.map(item=>{const c=record(item);
      return {status:text(c?.status)??'unknown',guide:text(c?.guide),source:text(c?.source),createdAt:time(c?.createdAt)}}):null;
    return {id:row.id,email:text(row.email),createdAt,lastSignInAt:time(row.lastSignInAt),emailConfirmed:row.emailConfirmed===true,
      anonymous:row.anonymous===true,reviews:count(row.reviews),claims,claimedGuide:flag(row.claimedGuide),
      websiteRequests:count(row.websiteRequests),savedGuides:count(row.savedGuides),suggestions:count(row.suggestions),siteAdmin:flag(row.siteAdmin)};
  });
  return {total:data.total as number,offset,limit,people};
}

export const sortNewestFirst=(people:readonly Person[])=>[...people].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.id.localeCompare(b.id));

export const claimLabel=(claim:PersonClaim)=>`${claim.guide??claim.source??'Unknown listing'}${claim.source&&claim.guide?` (${claim.source})`:''} — ${claim.status}`;

/** Short plain-language list of what the person did. */
export function activity(person:Person):string[]{
  const parts:string[]=[];
  const n=(value:number|null,one:string,many:string)=>{if(value)parts.push(`${value} ${value===1?one:many}`)};
  if(person.claimedGuide)parts.push('Claimed guide');
  for(const claim of person.claims??[])parts.push('Claim: '+claimLabel(claim));
  n(person.reviews,'review','reviews');
  n(person.websiteRequests,'website request','website requests');
  n(person.savedGuides,'saved guide','saved guides');
  n(person.suggestions,'guide suggestion','guide suggestions');
  if(person.siteAdmin)parts.push('Site admin');
  return parts;
}

/** Case-insensitive match on email, claimed listing names/ids and activity words. */
export function filterPeople(people:readonly Person[],query:string):Person[]{
  const words=query.toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length)return [...people];
  return people.filter(person=>{
    const haystack=[person.email??'',...activity(person)].join(' ').toLowerCase();
    return words.every(word=>haystack.includes(word));
  });
}

/** Spreadsheet-safe cell: quoted, and a leading = + - @ (or tab/CR) cannot start a formula. */
function cell(value:string|number|boolean|null):string{
  let s=value===null?'':String(value);
  if(/^[=+\-@\t\r]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}
export const PEOPLE_CSV_HEADER=['Email','Signed up','Last sign-in','Email confirmed','Claimed guide','Claims','Reviews','Website requests','Saved guides','Guide suggestions','Site admin','Account id'];
export function peopleCsv(people:readonly Person[]):string{
  const rows=people.map(p=>[p.email,p.createdAt,p.lastSignInAt,p.emailConfirmed,p.claimedGuide,(p.claims??[]).map(claimLabel).join('; '),
    p.reviews,p.websiteRequests,p.savedGuides,p.suggestions,p.siteAdmin,p.id].map(cell).join(','));
  return [PEOPLE_CSV_HEADER.map(cell).join(','),...rows].join('\r\n')+'\r\n';
}
