import { guideSlug, oregonGuides, oregonNameQualifier } from '@/lib/registry';
import { washingtonGuides } from '@/lib/washington';

type Entry = { href: string; name: string };

// Use the same public records as the sitemap, including the Washington suppression rules.
// Plain anchors keep the entire index available without JS or hundreds of route prefetches.
export function directoryGroups(state: 'Oregon' | 'Washington') {
  const entries: Entry[] = state === 'Oregon'
    ? oregonGuides.map(guide => {
        const name = guide.publicName ?? guide.name;
        const qualifier = oregonNameQualifier(guide);
        return { href: '/guides/' + guideSlug(guide), name: qualifier ? `${name} · ${qualifier}` : name };
      })
    : washingtonGuides.map(guide => ({ href: '/washington/' + guide.id, name: guide.name }));

  const groups = new Map<string, Entry[]>();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.href.localeCompare(b.href))) {
    const letter = entry.name.trim().charAt(0).toUpperCase();
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter)!.push(entry);
  }
  return [...groups];
}

export default function DirectoryIndex({ state }: { state: 'Oregon' | 'Washington' }) {
  return (
    <section className="directory-panel state-list directory-index" aria-labelledby="profile-index">
      <h2 id="profile-index">Browse {state} profiles by name</h2>
      {directoryGroups(state).map(([letter, entries]) => (
        <details key={letter}>
          <summary>{letter} ({entries.length})</summary>
          <ul>{entries.map(entry => <li key={entry.href}><a href={entry.href}>{entry.name}</a></li>)}</ul>
        </details>
      ))}
    </section>
  );
}
