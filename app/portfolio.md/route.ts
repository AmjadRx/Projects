import { portfolio, portfolioMarkdown } from '@/lib/portfolio';

/** Built once with the site, from its visible content: a static file on the deployment. */
export const dynamic = 'force-static';

/** /portfolio.md: the public feed (lib/portfolio.ts) as plain Markdown. */
export function GET(): Response {
  return new Response(portfolioMarkdown(portfolio()), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}
