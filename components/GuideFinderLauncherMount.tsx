// Patch 53: server component. Renders the floating "Ask" launcher only when the Guide Finder assistant would answer
// (helpBotAvailable: flag on, assistant on, a key, not killed, a shared counter store). Otherwise nothing is rendered
// and no help-bot code is sent. Like GuideFinderMount, a statically rendered page reads the environment when it is
// built, so switching the assistant on or off takes a new deployment.
import type { Env } from '../lib/guide-finder/config';
import { helpBotAvailable, homeConciergeAvailable } from '../lib/guide-finder/config';
import GuideFinderLauncher from './GuideFinderLauncher';

export default function GuideFinderLauncherMount({ env = process.env }: { env?: Env }) {
  if (!helpBotAvailable(env)) return null;
  return <GuideFinderLauncher hideOnHome={homeConciergeAvailable(env)} />;
}
