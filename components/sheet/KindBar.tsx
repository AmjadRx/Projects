'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import Icon from './Icon';

/** The kinds of page the projects index lists, and the way to the entries it does not, built on the server. */
export interface KindWords {
  /** The group's accessible name ("Filter by kind"). */
  label: string;
  /** The kinds with a page, in the order of the chips. */
  options: { key: string; label: string; count: number }[];
  /** Coursework and labs, on their own page. Absent while there is no entry. */
  labs?: { label: string; count: number; href: string };
}

/**
 * The chips over the domain filter on /projects (ARCHITECTURE_R4.md 4.3), in its look: Projects and
 * Competitions each show their own kind, and pressing the pressed one shows both again; Labs leads to
 * /labs. While the index holds one kind there is nothing to filter, so its chip only marks the
 * collection on show, beside the way to the other.
 */
export default function KindBar({
  label,
  options,
  labs,
  selected,
  onSelect,
  controls,
}: KindWords & {
  /** The chosen kind; '' is every kind. */
  selected: string;
  onSelect: (key: string) => void;
  controls: string;
}) {
  if (options.length < 2 && !labs) return null;
  return (
    <div className="ar-filter lb-kinds">
      <div className="ar-filter__row" role="group" aria-label={label}>
        {options.map((option) => {
          const words = (
            <>
              <span>{option.label}</span> <span className="ar-filter__n">{option.count}</span>
            </>
          );
          return options.length < 2 ? (
            <Link key={option.key} href="/projects" className="ar-filter__btn" aria-current="page">
              {words}
            </Link>
          ) : (
            <button
              key={option.key}
              type="button"
              className="ar-filter__btn"
              aria-pressed={selected === option.key}
              aria-controls={controls}
              onClick={() => onSelect(selected === option.key ? '' : option.key)}
            >
              {words}
            </button>
          );
        })}
        {labs ? (
          <Link href={labs.href} className="ar-filter__btn">
            <span>{labs.label}</span> <span className="ar-filter__n">{labs.count}</span>
            <Icon icon={ArrowRight} size={16} />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
