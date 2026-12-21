'use client';

import {useCallback,useEffect,useMemo,useState} from 'react';
import {activity,filterPeople,peopleCsv,readPeoplePage,sortNewestFirst,type Person} from '@/lib/admin-people';
import {submittedDate} from '@/lib/admin-attention';

const pageSize=500,maxPages=20;
type Phase='loading'|'ready'|'failed'|'forbidden';

/** Patch 34: every account on the site and what it did. Site admins only (checked by the server and database). */
export default function AdminPeople({epoch,getAccessToken}:{epoch:number;getAccessToken:(epoch:number)=>Promise<string|null>}){
  const [people,setPeople]=useState<Person[]>([]),[total,setTotal]=useState(0);
  const [phase,setPhase]=useState<Phase>('loading'),[query,setQuery]=useState(''),[notice,setNotice]=useState('');
  const load=useCallback(async(signal?:AbortSignal)=>{
    setPhase('loading');setNotice('');
    try{
      const rows:Person[]=[];let count=0;
      for(let page=0;page<maxPages;page++){
        const token=await getAccessToken(epoch);
        if(signal?.aborted)return;
        if(!token){setPhase('forbidden');return}
        const offset=page*pageSize;
        const response=await fetch('/api/launch',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal,
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({operation:'admin_people',offset,limit:pageSize})});
        if(response.status===401||response.status===403){setPhase('forbidden');return}
        if(!response.ok)throw new Error('unavailable');
        const data=readPeoplePage(await response.json(),offset,pageSize);
        rows.push(...data.people);count=data.total;
        if(data.people.length<pageSize)break;
      }
      if(signal?.aborted)return;
      setPeople(sortNewestFirst(rows));setTotal(count);setPhase('ready');
      if(count>rows.length)setNotice(`Showing the newest ${rows.length} of ${count} accounts.`);
    }catch{
      if(!signal?.aborted)setPhase('failed');
    }
  },[epoch,getAccessToken]);
  useEffect(()=>{
    const controller=new AbortController();
    void load(controller.signal);
    return ()=>controller.abort();
  },[load]);
  const shown=useMemo(()=>filterPeople(people,query),[people,query]);
  function exportCsv(){
    const url=URL.createObjectURL(new Blob([peopleCsv(shown)],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download=`rateyourguide-people-${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(link);link.click();link.remove();
    URL.revokeObjectURL(url);
  }
  return <section aria-labelledby="admin-people-heading" className="admin-people">
    <h2 id="admin-people-heading">People</h2>
    <p>Everyone with an account, newest first: what they claimed, reviewed, requested and saved. Emails are private; keep any export safe.</p>
    {phase==='loading'&&<p role="status">Loading people…</p>}
    {phase==='failed'&&<p role="alert">The people list could not be loaded. Try again.</p>}
    {phase==='forbidden'&&<p role="alert">Only site admins can see the people list. Sign in again with an admin account.</p>}
    {phase==='ready'&&<>
      <p role="status">{query?`${shown.length} of ${people.length} accounts match.`:`${total} ${total===1?'account':'accounts'}.`}{notice?' '+notice:''}</p>
      <div className="admin-people-tools">
        <label htmlFor="admin-people-search">Search people</label>
        <input id="admin-people-search" type="search" value={query} placeholder="Email, guide name, “review”…" onChange={e=>setQuery(e.target.value)}/>
        <div className="launch-actions">
          <button type="button" disabled={!shown.length} onClick={exportCsv}>Export CSV</button>
          <button type="button" className="admin-quiet" onClick={()=>void load()}>Refresh people</button>
        </div>
      </div>
      {shown.length===0?<p>{query?'No one matches that search.':'No accounts yet.'}</p>:
      <div className="admin-people-table"><table>
        <caption className="sr-only">Accounts, newest first</caption>
        <thead><tr><th scope="col">Email</th><th scope="col">Signed up</th><th scope="col">Last sign-in</th><th scope="col">What they did</th></tr></thead>
        <tbody>{shown.map(person=>{
          const done=activity(person);
          return <tr key={person.id}>
            <th scope="row">{person.email??(person.anonymous?'Anonymous session':'No email')}{!person.emailConfirmed&&person.email&&<span className="muted"> (unconfirmed)</span>}</th>
            <td>{submittedDate(person.createdAt)}</td>
            <td>{person.lastSignInAt?submittedDate(person.lastSignInAt):'Never'}</td>
            <td>{done.length?<ul>{done.map(item=><li key={item}>{item}</li>)}</ul>:'Signed up only'}</td>
          </tr>;
        })}</tbody>
      </table></div>}
    </>}
  </section>;
}
