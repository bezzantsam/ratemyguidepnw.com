// Patch 55: the "Conditions now" card. A server component: no client code, it renders once per cache window (lib/conditions/http.ts) with the
// river gauges, next tides and short forecast for a registry place (lib/conditions/waters.ts), each with its agency source, and the state's
// official regulation links. A page mounts it with its own slug: a place that is not in the registry, or whose sources all fail, renders nothing.
import { clockTime, flow, getConditionsForPlace, lastUpdated, localClock, stage, tideHeight, type PlaceConditions } from '@/lib/conditions';
import { localStamp, type TideEvent } from '@/lib/conditions/tides';
import styles from './ConditionsNow.module.css';

/** "High 2:01 AM 7.3 ft · Low 6:49 AM 4.3 ft; tomorrow high ..." (station local times; a day change is said once). */
export function tideLine(events: readonly TideEvent[], today: string): string {
  let day = today;
  return events.map((e, i) => {
    const next = e.local.slice(0, 10) !== day;
    day = e.local.slice(0, 10);
    const kind = e.type === 'high' ? 'high' : 'low';
    const lead = next ? `${i > 0 ? '; ' : ''}${i > 0 ? 'tomorrow' : 'Tomorrow'} ${kind}` : `${i > 0 ? ' · ' : ''}${i > 0 ? kind : kind[0].toUpperCase() + kind.slice(1)}`;
    return `${lead} ${localClock(e.local)} ${tideHeight(e.feet)}`;
  }).join('');
}

export function ConditionsCard({ c }: { c: PlaceConditions }) {
  if (!c.available) return null;
  const id = `conditions-${c.place.key}`;
  const today = localStamp(Date.parse(c.generatedAt), c.tz).slice(0, 10);
  const updated = lastUpdated(c);
  return (
    <section className={`${styles.card} surface-glow-subtle`} aria-labelledby={id}>
      <div className={styles.head}>
        <h2 id={id}>Conditions now</h2>
        <p>{c.place.label} · Updated <time dateTime={updated}>{clockTime(updated, c.tz)}</time></p>
      </div>
      {c.rivers.length > 0 && (
        <div className={styles.group}>
          <h3>River levels</h3>
          <ul>{c.rivers.map((r) => (
            <li key={r.site}><a href={r.url} rel="noreferrer">{r.name}</a> <span>{[r.cfs !== undefined ? flow(r.cfs) : '', r.feet !== undefined ? stage(r.feet) : ''].filter(Boolean).join(' · ')}</span></li>
          ))}</ul>
          <p className={styles.source}>Source: <a href="https://waterdata.usgs.gov/" rel="noreferrer">USGS Water Data</a> (provisional)</p>
        </div>
      )}
      {c.tides.length > 0 && (
        <div className={styles.group}>
          <h3>Next tides</h3>
          <ul>{c.tides.map((t) => (
            <li key={t.station}><a href={t.url} rel="noreferrer">{t.name}</a> <span>{tideLine(t.events, today)}</span></li>
          ))}</ul>
          <p className={styles.source}>Source: <a href="https://tidesandcurrents.noaa.gov/" rel="noreferrer">NOAA Tides &amp; Currents</a> predictions (MLLW)</p>
        </div>
      )}
      {c.forecast && (
        <div className={styles.group}>
          <h3>Forecast · {c.forecast.label}</h3>
          <ul>{c.forecast.periods.map((p) => (
            <li key={p.name}><strong>{p.name}:</strong> <span>{[p.short, p.temperature !== undefined ? `${p.temperature}°${p.unit ?? ''}` : '', p.wind ? `wind ${p.wind}` : ''].filter(Boolean).join(', ')}</span></li>
          ))}</ul>
          <p className={styles.source}>Source: <a href={c.forecast.url} rel="noreferrer">National Weather Service</a></p>
        </div>
      )}
      {c.regulations.length > 0 && (
        <p className={styles.regs}>Check the rules before you go: {c.regulations.map((r, i) => (
          <span key={r.url}>{i > 0 ? ' · ' : ''}<a href={r.url} rel="noreferrer">{r.label}</a></span>
        ))}</p>
      )}
    </section>
  );
}

export default async function ConditionsNow({ place }: { place: string }) {
  const c = await getConditionsForPlace(place);
  return c ? <ConditionsCard c={c} /> : null;
}
