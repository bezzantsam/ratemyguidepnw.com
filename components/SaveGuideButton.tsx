'use client';

import Link from 'next/link';
import {useId, useState} from 'react';
import AuthPanel, {client} from './AuthPanel';
import useAccountSavedGuides from './useAccountSavedGuides';
import {MAX_SAVED_GUIDES, savedGuideKey, type SavedGuideIdentity} from '@/lib/saved-guides';

/**
 * Patch 25a: "Save guide" on a guide profile. A secondary, text-styled action: rating stays the page's main button.
 * Saved guides have no feature flag of their own; like /saved they need account sign-in, so the control renders
 * nothing when sign-in is not configured (no Supabase client).
 */
export default function SaveGuideButton({href, name, guide}: {
  href: string;
  name: string;
  guide: SavedGuideIdentity;
}) {
  const {account, items, pending, change, retry} = useAccountSavedGuides();
  const [signIn, setSignIn] = useState(false);
  const [notice, setNotice] = useState<{account: typeof account; text: string; link?: boolean} | null>(null);
  const promptId = useId();
  if (!client) return null;
  const saved = items?.some(item => savedGuideKey(item) === savedGuideKey(guide)) ?? false;

  async function toggle() {
    if (!account) { setSignIn(value => !value); return; }
    const result = await change(saved ? 'remove' : 'save', [guide]);
    switch (result) {
      case 'saved': setNotice({account, text: 'Guide saved.', link: true}); break;
      case 'removed': setNotice({account, text: 'Guide removed from Saved guides.'}); break;
      case 'full': setNotice({account, text: `Your shortlist is full (${MAX_SAVED_GUIDES} guides maximum).`, link: true}); break;
      case 'unavailable': setNotice({account, text: 'Could not confirm the update. Reload Saved guides to check.'}); break;
    }
  }

  const shown = notice && notice.account === account ? notice : null;
  return <div className="save-guide-control">
    {account && items === null
      ? <button type="button" className="save-guide-button" onClick={retry}>Reload Saved guides</button>
      : <button type="button" className={saved ? 'save-guide-button saved' : 'save-guide-button'}
          onClick={() => void toggle()} disabled={account === undefined || !!account && (items === undefined || pending)}
          aria-expanded={account === null ? signIn : undefined}
          aria-controls={account === null && signIn ? promptId : undefined}
          aria-label={saved ? `Saved: ${name}. Remove from Saved guides` : `Save guide: ${name}`}>
          {saved ? <><span aria-hidden="true">✓ </span>Saved</> : 'Save guide'}
        </button>}
    {account === null && signIn && <div className="save-guide-signin" id={promptId}>
      <p>Sign in to save {name} to your private shortlist.</p>
      <AuthPanel profilePath={href}/>
    </div>}
    <div className="saved-guide-status" role="status">
      {account && items === null ? 'Saved guides are unavailable.'
        : shown ? <>{shown.text}{shown.link && <> <Link href="/saved">View Saved guides</Link></>}</> : ''}
    </div>
  </div>;
}
