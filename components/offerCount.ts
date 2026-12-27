export type OfferPlacement='header'|'home'|'for-guides'|'claim'|'ad'|'ad-request';

/** Adds one to a daily total. A count that cannot be sent never affects the page. */
export function countOffer(from:OfferPlacement){
  try{
    if(navigator.webdriver)return;
    const data=JSON.stringify({from});
    if(typeof navigator.sendBeacon==='function'&&navigator.sendBeacon('/api/website-offer-click',new Blob([data],{type:'application/json'})))return;
    void fetch('/api/website-offer-click',{method:'POST',keepalive:true,credentials:'omit',cache:'no-store',
      headers:{'content-type':'application/json'},body:data}).catch(()=>{});
  }catch{/* Not counted. */}
}
