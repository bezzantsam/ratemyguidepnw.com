import type {MetadataRoute} from 'next';
import {PUBLIC_ORIGIN} from './canonical-share';

/**
 * Training scrapers, bulk harvesters, and SEO tools. Named groups ignore the
 * default `*` rule, so each of these is a full Disallow: /.
 *
 * Search crawlers (Googlebot, Bingbot, Applebot, DuckDuckBot) and social
 * preview crawlers (facebookexternalhit, Twitterbot, LinkedInBot, Slackbot)
 * stay on the default allow rule. AI search crawlers such as OAI-SearchBot,
 * Claude-SearchBot, and PerplexityBot are also left on that default rule.
 */
export const DISALLOWED_CRAWLERS = [
  'GPTBot',
  'ClaudeBot',
  'anthropic-ai',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bytespider',
  'meta-externalagent',
  'FacebookBot',
  'Amazonbot',
  'cohere-ai',
  'Diffbot',
  'ImagesiftBot',
  'YouBot',
  'Timpibot',
  'omgili',
  'Omgilibot',
  'Webzio-Extended',
  'AI2Bot',
  'Ai2Bot-Dolma',
  'PanguBot',
  'MistralAI-Training',
  'GoogleOther',
  'AhrefsBot',
  'SemrushBot',
  'MJ12bot',
  'DotBot',
  'BLEXBot',
  'DataForSeoBot',
  'PetalBot',
  'SeekportBot',
  'serpstatbot',
  'ZoominfoBot',
  'Barkrowler',
] as const;

export const SEARCH_AND_SOCIAL_CRAWLERS = [
  'Googlebot',
  'Googlebot-Image',
  'Bingbot',
  'Applebot',
  'DuckDuckBot',
  'facebookexternalhit',
  'Facebot',
  'Twitterbot',
  'LinkedInBot',
  'Slackbot',
  'Discordbot',
  'WhatsApp',
  'TelegramBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
] as const;

export function productionRobots(): MetadataRoute.Robots {
  return {
    rules: [
      ...DISALLOWED_CRAWLERS.map(userAgent => ({userAgent, disallow: '/' as const})),
      {userAgent: '*', allow: '/', disallow: '/api/'},
    ],
    sitemap: PUBLIC_ORIGIN + '/sitemap.xml',
  };
}
