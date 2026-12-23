import { portfolio } from '@/lib/portfolio';

/** Built once with the site, from its visible content: a static file on the deployment. */
export const dynamic = 'force-static';

/** /portfolio.json: the public feed (lib/portfolio.ts). */
export function GET(): Response {
  return new Response(`${JSON.stringify(portfolio(), null, 2)}\n`, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
