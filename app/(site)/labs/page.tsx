import { Suspense } from 'react';
import type { Metadata } from 'next';
import LabRegister from '@/components/labs/LabRegister';
import Glass from '@/components/sheet/Glass';
import { FILTER_SCRIPT } from '@/lib/labFilter';
import { labGroups, labTerms } from '@/lib/labs';
import { JsonLd, pageMetadata } from '@/lib/meta';
import { homeMetaImage } from '@/lib/og/meta';
import { siteData } from '@/lib/site';
import { UI } from '@/lib/strings';
import { labsJsonLd } from '@/lib/structured-data';

export function generateMetadata(): Metadata {
  const { site } = siteData();
  return pageMetadata(site, { title: UI.labs.title, description: site.seo.description, path: '/labs', image: homeMetaImage(site) });
}

/**
 * Coursework and labs (ARCHITECTURE_R4.md 4.1): the register of every visible lab and coursework
 * page. While there is none the page says that entries are being added.
 */
export default function LabsPage() {
  const { labs, resolveLink } = siteData();
  const total = labs.length;
  return (
    <div className="hm-wrap st-page">
      <JsonLd data={labsJsonLd(labs)} />
      <script dangerouslySetInnerHTML={{ __html: FILTER_SCRIPT }} />
      <header className="st-head">
        <h1 className="st-title">{UI.labs.title}</h1>
        {total > 0 ? <p className="st-sub">{UI.labs.line}</p> : null}
      </header>
      {total > 0 ? (
        // In a Suspense boundary: hydrated after the head, in short slices (ARCHITECTURE.md 9: TBT).
        <Suspense>
          <LabRegister
            groups={labGroups(labs, resolveLink)}
            terms={{
              label: UI.labs.termLabel,
              all: { label: UI.labs.allTerms, count: total },
              options: labTerms(labs),
              results: Array.from({ length: total + 1 }, (_, n) => UI.labs.count(n, total)),
            }}
            words={{
              text: UI.labs.textLabel,
              none: UI.labs.none,
              clear: UI.labs.clear,
              columns: { code: UI.labs.code, title: UI.labs.entryTitle, term: UI.labs.term, evidence: UI.labs.evidence },
            }}
          />
        </Suspense>
      ) : (
        <Glass className="st-log-empty">
          <p>{UI.labs.empty}</p>
        </Glass>
      )}
    </div>
  );
}
