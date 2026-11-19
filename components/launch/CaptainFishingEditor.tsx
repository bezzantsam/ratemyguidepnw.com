'use client';

import {useEffect, useState} from 'react';
import {fishingOptions, type CaptainFishingDraft} from '@/lib/captain-fishing/catalog.mjs';
import {LaunchClientError, type GuideSource, type createLaunchClient} from '@/lib/launch-client';

type Props = {
  api: Pick<ReturnType<typeof createLaunchClient>, 'ownFishingDraft' | 'saveFishingDraft'>;
  source: GuideSource;
};

const commonIds = new Set(['trolling','jigging','fly-fishing','mooching','bottom-fishing','drift-fishing',
  'electric-fishing-reels','downriggers','manual-pot-pullers','electric-pot-pullers','crab-pots','spinning-tackle']);

function FishingChoices({kind, ids, disabled, onToggle}: {
  kind: 'method' | 'gear'; ids: string[]; disabled: boolean;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const label = kind === 'method' ? 'Fishing methods' : 'Gear';
  const options = fishingOptions.filter(option => option.kind === kind);
  const query = search.trim().toLowerCase();
  const visible = options.filter(option => query
    ? [option.label, ...option.aliases].some(text => text.toLowerCase().includes(query))
    : expanded || commonIds.has(option.id) || ids.includes(option.id));

  return <fieldset disabled={disabled}>
    <legend>{label}</legend>
    <details>
      <summary>{ids.length ? `${ids.length} selected` : `Choose ${label.toLowerCase()}`}</summary>
      <div>
        <label>Find {label.toLowerCase()}<input type="search" value={search}
          onChange={event => setSearch(event.target.value)}/></label>
        {visible.map(option =>
          <label key={option.id}><input type="checkbox" checked={ids.includes(option.id)}
            onChange={event => onToggle(option.id, event.target.checked)}/>{option.label}</label>
        )}
        {visible.length === 0 && <p>No matching options.</p>}
        {!query && <button type="button" onClick={() => setExpanded(value => !value)}>
          {expanded ? 'Show common options' : `Show all ${options.length} options`}
        </button>}
      </div>
    </details>
  </fieldset>;
}

export function CaptainFishingEditor({api, source}: Props) {
  const [draft, setDraft] = useState<CaptainFishingDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setDraft(null);
    setMessage('');
    api.ownFishingDraft(source).then(saved => {
      if (active) setDraft(saved);
    }).catch(() => {
      if (active) setMessage('Your private selections could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [api, source, refresh]);

  function toggle(field: 'methodIds' | 'gearIds', id: string, checked: boolean) {
    setDraft(previous => {
      if (!previous) return null;
      const ids = new Set(previous[field]);
      if (checked) ids.add(id);
      else ids.delete(id);
      return {...previous, [field]: fishingOptions.filter(item => ids.has(item.id)).map(item => item.id)};
    });
    setMessage('');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setMessage('');
    try {
      const saved = await api.saveFishingDraft(source, draft);
      setDraft(saved);
      setMessage('Your private selections were saved.');
    } catch (error) {
      if (error instanceof LaunchClientError && error.code === 'conflict') {
        setMessage('Your draft changed in another window. Reload the saved selections before editing again.');
        setDraft(null);
      } else {
        setMessage('We could not confirm the save. You can retry with the same selections.');
      }
    } finally {
      setSaving(false);
    }
  }

  return <form className="card launch-form" onSubmit={submit}>
    <h3>Your fishing methods and gear</h3>
    <p>Choose what you offer on your guided trips. These selections are your private captain draft.</p>
    {loading && <p role="status">Loading your selections…</p>}
    {draft && <>
      <FishingChoices kind="method" ids={draft.methodIds} disabled={saving}
        onToggle={(id, checked) => toggle('methodIds', id, checked)}/>
      <FishingChoices kind="gear" ids={draft.gearIds} disabled={saving}
        onToggle={(id, checked) => toggle('gearIds', id, checked)}/>
      <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save private selections'}</button>
    </>}
    {message && <p role="status">{message}</p>}
    {!loading && !draft && <button type="button" onClick={() => setRefresh(value => value + 1)}>Reload saved selections</button>}
  </form>;
}
