import Link from 'next/link';
import {charterOfferings} from '@/lib/charter-offerings-server';
import UnifiedSearch from '@/components/UnifiedSearch';import {directoryEntries} from '@/lib/directory';
import { directoryPageMetadata } from '@/lib/discoverability';

export const metadata = directoryPageMetadata('/guides');
export default function Page(){const enabled=process.env.NEXT_PUBLIC_RMG_LAUNCH_ENABLED==='true';return <main><p className="eyebrow">PACIFIC NORTHWEST · CAPTAIN DIRECTORY</p><h1>Find your fishing guide.</h1><p className="lead">Browse {directoryEntries.length.toLocaleString()} Oregon and Washington guide listings. {enabled?'Visit a profile to read published reviews or share your experience.':'Reviews and captain verification are currently unavailable.'}</p><UnifiedSearch entries={directoryEntries} charters={charterOfferings} reviewEnabled={enabled}/><p className="muted" style={{marginTop:24}}>Directory sources are not a live licensing check. No ratings have been fabricated. <Link href="/guides/verification">Learn what our verification labels mean →</Link></p></main>}
