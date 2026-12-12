// Patch 38: the website answer and note on the admin claim card ("Has website: <link>" / "No website — wants one" /
// "No website"), read back from the claim's evidence text. Claims from before patch 38 show their evidence as before.
import {parseClaimEvidence} from '@/lib/claim-evidence.mjs';
import PreviewSiteLink from './PreviewSiteLink';

export function claimWebsiteLine(evidence:string):string|null {
  const {website}=parseClaimEvidence(evidence);
  return website.kind==='yes'?`Has website: ${website.url}`:website.kind==='none'?(website.wantsWebsite?'No website — wants one':'No website'):null;
}

/** previewHref (patch 43): the listing's website preview, offered on a claim card that answered "No website". */
export default function ClaimEvidenceFacts({evidence,previewHref}:{evidence:string;previewHref?:string|null}) {
  const {website,note}=parseClaimEvidence(evidence);
  return <>
    {website.kind!=='unanswered'&&<><dt>Website</dt><dd className="admin-claim-website">{website.kind==='yes'
      ?<>Has website: <a href={website.url} target="_blank" rel="noopener noreferrer nofollow">{website.url.replace(/^https:\/\//,'')}<span className="sr-only"> (opens in a new tab)</span></a></>
      :<>{website.wantsWebsite?<strong>No website — wants one</strong>:'No website'}{previewHref&&<>{' · '}<PreviewSiteLink href={previewHref}/></>}</>}</dd></>}
    <dt>Evidence</dt><dd className="admin-evidence">{note||'Not supplied'}</dd>
  </>;
}
