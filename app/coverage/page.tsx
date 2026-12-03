import Link from 'next/link';
import { directoryEntries } from '@/lib/directory';
import { summarizePublicSourceCoverage } from '@/lib/public-coverage';

export default function CoveragePage() {
  const coverage = summarizePublicSourceCoverage(directoryEntries);
  const stateNames = coverage.states.map((item) => item.state);

  return (
    <main>
      <p className="eyebrow">PUBLIC DIRECTORY · COVERAGE</p>
      <h1>Where public source profiles are listed</h1>
      <p className="lead">
        This page counts visible directory profile IDs by the state of their source record.
        It does not count distinct operators, vessels, or service markets.
      </p>

      {coverage.states.length === 0 ? (
        <p>No public source profiles are currently listed.</p>
      ) : (
        <>
          <p>
            The public directory currently includes source profiles from{' '}
            {stateNames.join(' and ')}.
          </p>
          <table>
            <thead>
              <tr><th scope="col">Source state</th><th scope="col">Visible profiles</th></tr>
            </thead>
            <tbody>
              {coverage.states.map((item) => (
                <tr key={item.state}>
                  <th scope="row">{item.state}</th>
                  <td>{item.profileCount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <p className="muted">
        State affiliation labels and source state are different. An affiliated state does not
        move a profile into that state&apos;s source count. These counts do not establish that a
        guide serves an entire state or market. States absent from this table are not represented
        in the current public directory; absence does not mean no guides operate there.
      </p>
      <p><Link href="/guides">Browse all visible listings →</Link></p>
    </main>
  );
}
