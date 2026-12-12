import { notFound } from 'next/navigation';
import data from '@/lib/national-profiles/data/south-carolina.json';
import { findProfile, ProfilePage, profileMetadata, profileStaticParams } from '@/lib/national-profiles/render';
import type { StateProfiles } from '@/lib/national-profiles/types';

// Profiles render on first request and are then cached (as /washington/[id] does); nothing is prebuilt. Only an id in this
// state's data file (the registered ids, lib/national-profiles/profile-ids.json) renders; any other id is a 404.
const profiles = data as unknown as StateProfiles;
export const revalidate = 600;
export const generateStaticParams = () => profileStaticParams(profiles);

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const profile = findProfile(profiles, (await params).id);
  if (!profile) notFound();
  return profileMetadata(profiles, profile);
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const profile = findProfile(profiles, (await params).id);
  if (!profile) notFound();
  return <ProfilePage data={profiles} profile={profile} />;
}
