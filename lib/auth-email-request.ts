export type EmailRequestState = 'pending'|'requested'|'email_limit'|'request_limit'|'unconfirmed';
type EmailRequest = {mailbox:string;state:EmailRequestState;at:number};
const key='rmg-auth-email-requests:v1';
const lastKey=key+':mailbox';
const requestStates=new Set<EmailRequestState>(['pending','requested','email_limit','request_limit','unconfirmed']);
const recentMs=10*60_000;
// Client-side duplicate guard. Supabase and its delivery provider impose their own limits.
const repeatMs=60_000;
const inFlight=new Set<string>();
let memory:EmailRequest[]=[];

export function mailboxAddress(input:string):string {
 return input.trim().toLowerCase();
}

function requestHistory(now=Date.now()):EmailRequest[] {
 try {
  const raw=window.sessionStorage.getItem(key);
  if(raw!==null)memory=JSON.parse(raw);
 }catch{/* Browser storage can be disabled. */}
 if(!Array.isArray(memory))memory=[];
 return memory.filter(row=>row&&typeof row.mailbox==='string'&&requestStates.has(row.state)&&
  Number.isFinite(row.at)&&row.at<=now&&now-row.at<recentMs);
}

export function recentEmailRequest(mailbox:string):EmailRequest|undefined {
 return requestHistory().find(row=>row.mailbox===mailbox);
}

export function emailRetryAfter(mailbox:string):number {
 const row=recentEmailRequest(mailbox);
 return row?Math.max(0,row.at+repeatMs-Date.now()):0;
}

export function rememberEmailRequest(mailbox:string,state:EmailRequestState) {
 const at=Date.now();
 memory=[{mailbox,state,at},...requestHistory(at).filter(row=>row.mailbox!==mailbox)].slice(0,8);
 try {
  window.sessionStorage.setItem(key,JSON.stringify(memory));
  window.sessionStorage.setItem(lastKey,mailbox);
 }catch{/* The in-memory guard still applies. */}
}

export function forgetRecentMailbox() {
 try{window.sessionStorage.removeItem(lastKey)}catch{/* Storage is optional. */}
}

export function recentMailbox():string {
 try{
  const mailbox=window.sessionStorage.getItem(lastKey);
  return mailbox&&recentEmailRequest(mailbox)?mailbox:'';
 }catch{return ''}
}

export function beginEmailRequest(mailbox:string):boolean {
 if(inFlight.has(mailbox)||emailRetryAfter(mailbox)>0)return false;
 inFlight.add(mailbox);
 return true;
}

export function endEmailRequest(mailbox:string) {
 inFlight.delete(mailbox);
}

export function clearFailedRequest(mailbox:string) {
 memory=requestHistory().filter(row=>row.mailbox!==mailbox);
 try{window.sessionStorage.setItem(key,JSON.stringify(memory))}catch{/* Storage is optional. */}
}
