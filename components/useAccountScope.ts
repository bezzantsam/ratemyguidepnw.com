'use client';

import {useEffect,useState} from 'react';
import {client} from './AuthPanel';

export type AccountScope = {
  id:string|null;
  generation:number;
  current:()=>boolean;
  token:()=>Promise<string|null>;
  expire:()=>void;
};

// Invalidate old callbacks synchronously, even before React commits the next render.
// A token refresh for the same user leaves their unsaved work alone.
export function useAccountScope({verifyDraftOwner=false}={}) {
  const [scope,setScope]=useState<AccountScope|null>(null);
  useEffect(()=>{
    let mounted=true, notification=0, generation=0;
    let active:AccountScope|undefined;
    function observe(id:string|null){
      if(!mounted||active?.id===id)return;
      const current=()=>mounted&&active===next;
      const next:AccountScope={
        id,generation:++generation,current,
        expire(){if(current())observe(null)},
        async token(){
          if(!id||!current())return null;
          const result=await client?.auth.getSession();
          const session=result?.error?null:result?.data.session;
          return current()&&session?.user.id===id?session.access_token:null;
        },
      };
      active=next;
      setScope(next);
    }
    if(!client){observe(null);return ()=>{mounted=false}}
    const {auth}=client;
    let deadline:number|undefined;
    function stopWaiting(){
      window.clearTimeout(deadline);
      deadline=undefined;
    }
    function check(version:number){
      // Bound the entire wait, even if more notifications arrive while offline.
      deadline??=window.setTimeout(()=>{
        deadline=undefined;
        ++notification;
        observe(null);
      },5000);
      function finish(id:string|null){
        if(!mounted||version!==notification)return;
        stopWaiting();
        observe(id);
      }
      // Never call back into auth synchronously from a notification.
      void Promise.resolve().then(async()=>{
        if(!mounted||version!==notification)return;
        const {data,error}=await auth.getSession();
        finish(error?null:data.session?.user.id??null);
      }).catch(()=>finish(null));
    }
    const {data:{subscription}}=auth.onAuthStateChange((_event,session)=>{
      if(!mounted)return;
      const version=++notification;
      const id=session?.user.id??null;
      if(id===active?.id)return;
      if(!verifyDraftOwner||!id){stopWaiting();observe(id);return}
      active=undefined;
      setScope(null);
      check(version);
    });
    if(!notification)check(0);
    return ()=>{mounted=false;stopWaiting();subscription.unsubscribe()};
  },[verifyDraftOwner]);
  return scope;
}
