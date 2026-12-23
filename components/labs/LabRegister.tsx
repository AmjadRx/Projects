'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Search } from 'lucide-react';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import FilterBar, { type FilterWords } from '@/components/sheet/FilterBar';
import Icon from '@/components/sheet/Icon';
import { FILTER_MARK, filterLabs, MAX_TEXT, NO_FILTER, readFilter, writeFilter, type LabFilter, type LabGroup } from '@/lib/labFilter';

/** The register's words, from lib/strings.ts on the server. */
export interface RegisterWords {
  text: string;
  none: string;
  clear: string;
  columns: { code: string; title: string; term: string; evidence: string };
}

const REGISTER_ID = 'lab-register';

/** Where the history entry keeps the row a visitor opened, so Back gives it focus again. */
const OPENED_ROW = 'labRow';

/** useLayoutEffect in the browser; the server, which draws no layout, would warn about it. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Calls `onChange` when the page's address changes, whoever changed it. It stands alone because
 * useSearchParams keeps its Suspense boundary out of the static HTML, and the register's rows
 * belong in it.
 */
function AddressWatch({ onChange }: { onChange: () => void }) {
  const query = useSearchParams().toString();
  useBeforePaint(onChange, [query, onChange]);
  return null;
}

/**
 * The register of coursework and labs (ARCHITECTURE_R4.md 4.1), drawn as the home page's index is:
 * one sheet of glass, the entries under their discipline, each row one link. With no script every
 * row shows. A term and some words narrow it at once, with no page load, and the address keeps the
 * choice, so a filtered register can be shared and comes back with the Back button. The address is
 * read before the first paint, or Back would put the page where the row was in the whole register.
 * On a phone each row stacks (app/styles/labs.css).
 */
export default function LabRegister({ groups, terms, words }: { groups: LabGroup[]; terms: FilterWords; words: RegisterWords }) {
  const [filter, setFilter] = useState<LabFilter>(NO_FILTER);
  const field = useRef<HTMLInputElement>(null);
  const register = useRef<HTMLDivElement>(null);
  /** The filter as it stands, for a second change before React has drawn the first. */
  const latest = useRef(NO_FILTER);
  // The address's query as last read or written here. The router reports a change late, so a letter
  // typed meanwhile would be lost if the report were believed instead of the address.
  const seen = useRef('');

  const show = useCallback((next: LabFilter) => {
    latest.current = next;
    setFilter(next);
  }, []);

  const readAddress = useCallback(() => {
    const query = window.location.search;
    if (query === seen.current) return;
    seen.current = query;
    show(readFilter(query, terms.options.map((option) => option.key)));
  }, [show, terms]);

  const choose = useCallback(
    (change: Partial<LabFilter>) => {
      // A visitor can be faster than the first reading: the change goes on top of what the address asks.
      readAddress();
      const next = { ...latest.current, ...change };
      show(next);
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${writeFilter(next)}${window.location.hash}`);
        seen.current = window.location.search;
      } catch {
        // Safari refuses many changes in a short time. The filter works on, and the next change is written.
      }
    },
    [readAddress, show],
  );

  // AddressWatch arrives a moment after the register, so the first reading is made here, and with it
  // whatever was typed before the scripts came. Only then: fresh page data runs this again, when the
  // field still holds the words that a new address has dropped.
  const isRead = useRef(false);
  useBeforePaint(() => {
    const typed = isRead.current ? '' : (field.current?.value ?? '');
    isRead.current = true;
    if (typed !== '' && typed !== latest.current.text) choose({ text: typed });
    else readAddress();
    document.documentElement.removeAttribute(FILTER_MARK);
  }, [choose, readAddress]);

  // Back from an entry: focus returns to the row that led there, once the filter has drawn it.
  useEffect(() => {
    const opened: unknown = window.history.state?.[OPENED_ROW];
    const row = [...(register.current?.querySelectorAll<HTMLAnchorElement>('.lb-row') ?? [])].find((link) => link.getAttribute('href') === opened);
    row?.focus({ preventScroll: true });
  }, []);

  // One element for good: a new one would reach the watcher before it has hydrated, which React reports.
  const watch = useMemo(
    () => (
      <Suspense>
        <AddressWatch onChange={readAddress} />
      </Suspense>
    ),
    [readAddress],
  );

  const shown = filterLabs(groups, filter);
  const count = shown.reduce((sum, group) => sum + group.rows.length, 0);

  return (
    <>
      {watch}
      <div className="lb-tools">
        <label className="lb-find">
          <span className="lb-find__label">{words.text}</span>
          <span className="lb-find__field">
            <Icon icon={Search} size={18} />
            <input
              ref={field}
              type="search"
              value={filter.text}
              maxLength={MAX_TEXT}
              autoComplete="off"
              spellCheck={false}
              aria-controls={REGISTER_ID}
              onChange={(event) => choose({ text: event.target.value })}
            />
          </span>
        </label>
        <FilterBar {...terms} shown={count} selected={filter.term} onSelect={(term) => choose({ term })} controls={REGISTER_ID} />
      </div>

      <div id={REGISTER_ID} ref={register} className="lb-reg ar-glass">
        {shown.length > 0 ? (
          <div className="lb-reg__head" aria-hidden="true">
            <span>{words.columns.code}</span>
            <span>{words.columns.title}</span>
            <span>{words.columns.term}</span>
            <span>{words.columns.evidence}</span>
          </div>
        ) : (
          <div className="lb-none">
            <p>{words.none}</p>
            <button
              type="button"
              className="ar-btn ar-btn--secondary"
              onClick={() => {
                choose(NO_FILTER);
                field.current?.focus();
              }}
            >
              <span className="ar-btn__label">{words.clear}</span>
            </button>
          </div>
        )}
        {shown.map((group) => (
          <section key={group.domain} className="lb-group" aria-label={group.domain}>
            <h2 className="lb-group__title">{group.domain}</h2>
            <ul className="lb-group__list">
              {group.rows.map((row) => (
                <li key={row.href}>
                  <Link
                    href={row.href}
                    className="lb-row"
                    onClick={() => window.history.replaceState({ ...window.history.state, [OPENED_ROW]: row.href }, '')}
                  >
                    <span className="lb-row__code">{row.code}</span> <span className="lb-row__title">{row.title}</span>{' '}
                    <span className="lb-row__term">{row.term}</span> {row.line ? <span className="lb-row__line">{row.line}</span> : null}{' '}
                    {row.evidence ? (
                      <span className="lb-row__evidence">
                        <span className="lb-row__label">{words.columns.evidence}: </span>
                        {row.evidence}
                      </span>
                    ) : null}
                    <span className="lb-row__go" aria-hidden="true">
                      <Icon icon={ArrowRight} size={18} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
