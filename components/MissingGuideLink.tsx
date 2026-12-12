import Link from 'next/link';

export default function MissingGuideLink({query,state}:{query:string;state:string}) {
  const params=new URLSearchParams();
  if(query.trim())params.set('name',query.trim());
  if(state==='Oregon'||state==='Washington')params.set('state',state==='Oregon'?'OR':'WA');
  const search=params.toString();
  return <p className="search-actions">
    <Link className="button" href={'/suggest-guide'+(search?'?'+search:'')}>My guide isn’t listed</Link>
  </p>;
}
