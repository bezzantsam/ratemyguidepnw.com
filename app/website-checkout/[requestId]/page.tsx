import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import WebsiteCheckout from '@/components/WebsiteCheckout';

// Private, per-request page: only the request's own signed-in owner gets data from the API.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {title: 'Your website plan | Rate Your Guide', robots: {index: false, follow: false}};

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export default async function WebsiteCheckoutPage({params, searchParams}: {
  params: Promise<{requestId: string}>; searchParams: Promise<{checkout?: string | string[]}>;
}) {
  const {requestId} = await params;
  if (!uuid.test(requestId)) notFound();
  const {checkout} = await searchParams;
  const result = checkout === 'return' || checkout === 'cancelled' ? checkout : null;
  return <main className="page-shell">
    <h1>Your website plan</h1>
    <WebsiteCheckout requestId={requestId.toLowerCase()} result={result}/>
  </main>;
}
