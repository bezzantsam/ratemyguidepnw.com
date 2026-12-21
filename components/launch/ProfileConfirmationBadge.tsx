'use client';

import {useEffect, useState} from 'react';
import type {GuideSource} from '@/lib/launch-client';
import {readProfileConfirmation} from '@/lib/profile-confirmation-client';

export default function ProfileConfirmationBadge({jurisdiction, sourceId}: GuideSource) {
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    readProfileConfirmation({jurisdiction, sourceId}, controller.signal).then(value => {
      if (!controller.signal.aborted) setConfirmed(value);
    }).catch(() => {
      if (!controller.signal.aborted) setConfirmed(false);
    });
    return () => controller.abort();
  }, [jurisdiction, sourceId]);
  if (!confirmed) return null;
  return <details className="profile-confirmation">
    <summary><span className="trust-state trust-state-source">Profile confirmed by Sam</span></summary>
    <p>Sam contacted the guide directly to confirm this listing.</p>
  </details>;
}
