'use client';

export interface FilterOption {
  /** Lowercase key from domainKey(). */
  key: string;
  label: string;
  count: number;
}

/** The filter's words and options, built on the server (DomainFilter's domainFilter, app/(site)/labs/page.tsx). */
export interface FilterWords {
  /** The group's accessible name ("Filter by domain"). */
  label: string;
  all: Omit<FilterOption, 'key'>;
  options: FilterOption[];
  /** The result line for each number of matches, from none to all of them ("6 of 12 projects"). */
  results: string[];
}

/**
 * The domain filter on /projects (bundle FilterBar, bundle.css 31; docs/V3_PLAN.md D-58) and the term
 * filter on /labs: toggle buttons with aria-pressed in a labelled group, "All" first, each with its
 * count, never pills. The result line is announced politely. The pressed state and the count change
 * at once, and focus stays on the pressed button while the cards reflow (motion sheet 7.4;
 * ProjectExplorer owns the choice and the cards). Phones get one row that scrolls sideways.
 *
 * Every word arrives in props (DomainFilter builds them from lib/strings.ts on the server).
 */
export default function FilterBar({
  label,
  all,
  options,
  results,
  shown,
  selected,
  onSelect,
  controls,
}: FilterWords & {
  /** How many items the page shows now, with every filter it has. */
  shown: number;
  /** The chosen option's key; '' is All. */
  selected: string;
  onSelect: (key: string) => void;
  /** The id of the element that holds the items. */
  controls?: string;
}) {
  const buttons = [{ key: '', label: all.label, count: all.count }, ...options];

  return (
    <div className="ar-filter">
      <div className="ar-filter__row" role="group" aria-label={label}>
        {buttons.map((option) => (
          <button
            key={option.key || 'all'}
            type="button"
            className="ar-filter__btn"
            aria-pressed={selected === option.key}
            aria-controls={controls}
            onClick={() => onSelect(option.key)}
          >
            <span>{option.label}</span>
            <span className="ar-filter__n">{option.count}</span>
          </button>
        ))}
      </div>
      <p className="ar-filter__count" aria-live="polite">
        {/* New with each choice, so a choice that leaves the same number is announced too. */}
        <span key={selected}>{results[shown]}</span>
      </p>
    </div>
  );
}
