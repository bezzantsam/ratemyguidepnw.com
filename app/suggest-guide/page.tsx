import {notFound} from 'next/navigation';
import ListingSuggestionForm from '@/components/ListingSuggestionForm';

export const dynamic='force-dynamic';

export default async function SuggestGuidePage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  if(process.env.RMG_GUIDE_SUGGESTIONS_ENABLED!=='true')notFound();
  const {name,state}=await searchParams;
  return <main className="launch-controls">
    <h1>Suggest a guide</h1>
    <p>Send a guide’s public business details for moderator review.</p>
    <ListingSuggestionForm initialName={typeof name==='string'?Array.from(name.trim()).slice(0,120).join(''):''}
      initialState={state==='OR'||state==='WA'?state:''}/>
  </main>;
}
