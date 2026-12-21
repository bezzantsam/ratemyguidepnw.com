// The browser sends only the public source ID. A version identifies the
// server's catalog row, and SQL separately checks verified claim eligibility.
export function washingtonClaimSource(sourceId,env,versionFor){
 if(env.RMG_CLAIMS_ENABLED!=='true'||env.RMG_WA_CLAIMS_ENABLED!=='true'||
  typeof sourceId!=='string'||!/^wa-[0-9]{3,9}$/.test(sourceId))return undefined;
 const digest=versionFor?.(sourceId,'catalog');
 if(typeof digest!=='string'||!(/^[0-9a-f]{64}$/).test(digest))return undefined;
 return sourceId+'@claim:'+digest;
}
