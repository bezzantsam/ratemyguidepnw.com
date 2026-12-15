import {directoryEntries} from '@/lib/directory';
import {findGuideIdentities} from '@/lib/directory-query';
import type {ConfirmationSearch} from '@/lib/profile-confirmation-client';
import {AuthCheck} from '@/components/launch/AuthCheck';
import {AdminConsole} from '@/components/launch/AdminConsole';
import {linkedModerationReview} from '@/lib/moderation-link';

export const dynamic='force-dynamic';

function confirmationSearch(value: string | string[] | undefined): ConfirmationSearch {
 const query = typeof value === 'string' && value.length <= 200 ? value.trim() : '';
 if (!query) return {query:'', matches:[], total:0};
 const exact = directoryEntries.find(guide => guide.href === query || guide.id.toLowerCase() === query.toLowerCase());
 const matches = exact ? [exact] : query.startsWith('/') ? [] : findGuideIdentities(directoryEntries, query, 'All');
 return {query, total:matches.length, matches:matches.slice(0,12).map(guide => ({
   jurisdiction:guide.href.startsWith('/washington/') ? 'WA' : 'OR',
   sourceId:guide.id, name:guide.name, business:guide.business, href:guide.href,
 }))};
}

/** The enabled console still authorizes each operation on the server. */
export default async function AdminPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=await searchParams;
 const reviewsEnabled=process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true'&&process.env.RMG_LAUNCH_ENABLED==='true';
 const claimsEnabled=process.env.RMG_CLAIMS_ENABLED==='true'&&
   (process.env.NEXT_PUBLIC_RMG_CLAIMS_ENABLED==='true'||process.env.RMG_WA_CLAIMS_ENABLED==='true');
 if(claimsEnabled&&!reviewsEnabled)return <AdminConsole claimsEnabled claimsOnly/>;
 if(reviewsEnabled)return <AdminConsole confirmationSearch={confirmationSearch(params.confirmGuide)} linkedReview={linkedModerationReview(params.source,params.review)}
   guidePhotosEnabled={process.env.RMG_GUIDE_PHOTOS_ENABLED==='true'&&process.env.RMG_CLAIMS_ENABLED==='true'}
   suggestionsEnabled={process.env.RMG_GUIDE_SUGGESTIONS_ENABLED==='true'}
   offeringsEnabled={process.env.RMG_GUIDE_OFFERINGS_ENABLED==='true'}
   claimsEnabled={claimsEnabled}/>;
 if(process.env.NEXT_PUBLIC_RMG_AUTH_CHECK_ENABLED==='true')return <main className="launch-controls">
  <p className="eyebrow">SITE OPERATIONS</p>
  <h1>Moderator sign-in</h1>
  <AuthCheck moderator/>
 </main>;
 return <main><p className="eyebrow">SITE OPERATIONS</p><h1>Moderation unavailable</h1>
  <p>Claims and review moderation are not available in this read-only directory.</p>
 </main>;
}
