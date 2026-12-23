# Architecture

A short public summary of how this site is built. It is a static portfolio drawn as an
engineering drawing sheet, with an admin that edits the content through git.

## Stack

- Next.js 14.2 (App Router), React 18, TypeScript, and Tailwind CSS 3 over design tokens in
  `app/tokens.css`, in two themes: Blueprint (dark) and Whiteprint (light).
- Content as JSON validated by a zod schema; Motion and Motion+ for animation; three.js for the
  sky and the 3D model viewer.
- Archivo and B612 Mono, served as subsets: a preloaded file for the characters the pages use and
  a second file fetched only for any other character, with fallback faces sized to match them so
  nothing shifts when they arrive.
- Hosted on Vercel. GitHub holds the code and the content; Vercel Blob holds media files over
  4 MB.
- A framework upgrade (Next.js 16, React 19, Tailwind CSS 4) is planned and has not run yet.

## Repository layout

| folder | what it holds |
|---|---|
| `app/` | Routes: the public pages in the `(site)` group, `/admin`, the API routes, metadata, the sitemap, robots, the icons, and the generated share images. |
| `components/` | The drawing-sheet design system (`sheet/`), the site chrome, the home page, the register of labs, the Evidence section, the command palette, the viewers (image, video, audio, document, 3D model), the sky, and the admin. |
| `lib/` | Loading and validating content, the content rules, the motion numbers (`lib/motion.ts`), the theme, metadata and structured data, the share-image renderer (`lib/og/`), and the media helpers. |
| `content/` | `site.json` and one file per page (a project, a competition, a lab, or coursework): every word the site shows. |
| `public/` | Media files, and the sky's star data and still images. |
| `scripts/` | The checks (content, secrets, lockfile, sky), the evidence importer, the list of photos still needed, the Lighthouse CI runner, and the build helpers. |
| `tests/` | Unit tests, build tests, and the end-to-end and accessibility suite (`tests/e2e/`). |
| `docs/` | These summaries, the rebuild plan, and the acceptance report. |
| `.github/` | The CI workflow. |

## Content

`content/site.json` holds the site-wide settings, the home page, about, experience, contact, and
the build log entries that are on no project's page (each may name the project it belongs to);
each project is one file with its title block, pitch, highlights, and an ordered list of blocks
(text, images, galleries, video, audio, documents, 3D models, roadmaps, logs, and more). A project
with `visible: false`, and any empty field, leaves no trace anywhere: pages, links, metadata,
structured data, the sitemap, the palette's index, the public feed, or the share images.

Schema 3.1 adds optional fields, so older content is valid as it is and `schemaVersion` stays at 3:

| field | on | what it does |
|---|---|---|
| `kind` | a page | `project` (also when absent), `competition`, `lab`, or `coursework`: which list the page is in |
| `course` | a lab or coursework page, where it is required | the course's `code`, `title`, `term`, and optional `tools`. The page's `domain` is then one of the eight groups of `/labs` |
| `evidence` | a page | what backs the page up, each item with an `id`, a `kind`, its `media` (or a `url`, for a repository or a link), a `title`, and a `credit`; optionally a `caption`, a `date`, and `download` |
| `evidence` | an honors entry | pictures, videos, or 3D models that open in the lightbox |

An evidence item of kind `file` may leave the `kind` of its media reference out, since a ZIP or a CAD
file has none. The site hosts every evidence file itself, in the repository or in Blob; the content
check refuses any other address (a YouTube or Vimeo video aside), a cloud-drive link, and a report on a
lab page credited as own or team work.

## Pages

`/`, `/projects` (projects and competitions), `/labs` (labs and coursework), `/projects/[slug]` (a
page of any kind), `/about`, `/experience`, `/log` (every log entry from every visible page and from
the site file, newest first; an entry about a hidden project hides with it), `/contact`, and a "Sheet
not found" page. Every public page is static. Also:

- **The register, `/labs`.** One row per entry under its discipline, the newest term first. A term
  filter and a text filter work in the browser with no page load, and the address keeps them
  (`/labs?term=fall-2024&q=beam`). Every row is in the static HTML, so the register works without
  JavaScript. An entry's page is the project page with a compact title block: the course, its code,
  the term, and the tools, and no maturity scale.
- **Evidence.** After a page's blocks, grouped by kind, in the site's own viewers, each item with who
  it is credited to. A document's reader loads only when a visitor presses Read; "Open file" opens the
  file itself in a new tab; a download shows only where the content offers one.
- **The command palette.** Ctrl or Cmd with K, or the search button in the nav, opens a search
  over the pages, the visible projects and lab entries, and their sections. It is keyboard first, keeps
  focus inside while open, and closes on Escape. Its code and index load only when needed.
- **Print.** A project page prints as one landscape drawing sheet on white: the frame, the title,
  the cover with its dimensions, the notes, the tables, and the title block. Other pages print
  plainly on white, without the nav, the sky, controls, or motion.
- **Share images.** Generated at build time in the sheet style for the home page and for each
  project and lab entry, from the site's own fonts.
- **Search engines.** Per-page titles, descriptions, canonical addresses, and Open Graph and
  Twitter cards; JSON-LD with `Person` on the home page, `CollectionPage` on `/labs`, and
  `CreativeWork` on each project and lab entry (which is `about` its `Course`), built only from fields
  the page shows; a sitemap of the visible pages; icons and a web manifest. The admin and the
  development pages carry `noindex`.

## The public feed

`/portfolio.json` holds what a visitor can see on the site, and each page's tags, for other tools to
read; `/portfolio.md` says the same as plain Markdown. Both are files built with the site from its
visible content (`lib/portfolio.ts`), and the head of every page but the not found page links them with
`rel="alternate"`. Neither carries an email address or a phone number: a link to one is left out, and
so is any text that holds one.

| key | what it holds |
|---|---|
| `version` | 1, the version of this shape |
| `generated` | the day the site was built, `YYYY-MM-DD` |
| `site` | the site's address |
| `person` | `name`, `headline`, `focusLine`, and `links` (each a `label` and a `url`) |
| `projects`, `labs`, `competitions` | the pages of each kind, in the site's order; `labs` holds coursework too |
| `experience`, `honors`, `skills`, `education` | the entries of those parts of the site, in its order |

Every list holds items of one shape:

| field | what it is |
|---|---|
| `id` | a page's slug, or a slug of the title for the rest; the same on every build, and used once in its list |
| `title` | the page's title; for a job, the role and the company; for education, the degree and the school |
| `summary` | one line: a page's pitch, a job's first bullet, an honor's note, a school's details. Absent when the site has none |
| `dates` | as the site writes them, such as "Feb 2026 to present". Absent when the site has none |
| `tags` | a page's tags, or a skill's group; empty for the rest |
| `url` | the full address of the page that shows it |
| `evidence` | what a visitor can open, each with its `title`, its `kind`, and its `url` |

`PortfolioSchema` in the same file is the contract: a build whose feed does not fit it fails.

## Evidence and photos

- **`npm run evidence:import -- <folder>`** brings a folder of cleared files and its `manifest.json` into
  the site. It takes only items whose `release` there is "yes" (one on "hold" waits, one with "no" was
  dropped for good, and a `note` is for the owner alone), converts pictures to WebP, strips the metadata
  of pictures, PDFs, and Office files, writes the file under `public/media/<slug>/`, and puts the
  reference where the item says: a cover, a gallery, the hero, a page's evidence, or an honors entry.
  A file over 4 MB is listed for an upload in the admin instead. It reads nothing outside the folder
  it is given and never uses the network.
  - **What it checks.** The content rules run over an item's words. Over the words inside a document run
    the two that hold for any text (no cloud-drive link, the owner's name spelled right) and the private
    terms. Where `CONTENT_BLOCKLIST` is not set the command stops, since a file in a public repository
    stays in its history; `--without-private-terms` goes on without that check. A PDF must show the same
    pages after it is cleaned, and one with a bookmark that says what no page shows is skipped. An item
    that fails is skipped with the reason, and the others go on. The report names a page that has no
    text, such as a scan. The importer cannot tell whether a name on a page may be public: that is
    decided before an item is released.
  - **After the import.** `check:content` reads the PDF, Office, CSV, and text files under
    `public/media/` for the private terms before every build that has the list, as on Vercel. It fails
    on a hit and on a file that cannot be opened, and names what it could not read in the others.
  - **Running it again.** A run with nothing new changes nothing. `content/evidence-imports.json`,
    committed with an import, holds the place of each item and digests of its words and its file, so a
    later run knows its own work from the owner's: a cover chosen in the admin, a picture replaced or
    taken off, and better words all stay. It writes only the words that the manifest has changed since,
    and takes back a caption that the manifest has dropped.
- **`npm run photos:needed`** writes `docs/PHOTOS_NEEDED.md`: every visible page without a cover, and
  every honors and experience entry without a picture, with the kind of picture that would fit. The
  admin shows the same list.

## The hero and the sky

The home page's hero shows one of three things, chosen in the admin: a line drawing of Raven, the
owner's aircraft project, with a thermal lens that follows the pointer; the owner's photo or video;
or the owner's 3D model. Behind every page is a sky drawn from a real star catalog and a real Milky
Way image, as seen over Santa Clara. It runs in three tiers (full, light, and a still image),
steps down by itself when the frame rate drops, and stops when the tab is hidden or idle. The
still image is what every page paints first; the live sky loads after the page is interactive.

## Motion

Motion follows the design's motion sheets. Under reduced motion, or with the footer's "Pause
motion" control, nothing moves by itself and no content is lost.

## The admin

`/admin` edits all content and media. A save is one commit on a draft branch, Vercel builds a
preview of it, and Publish fast-forwards the live branch to the draft. Every save and every build
runs the content check. See `docs/ADMIN_GUIDE.md`.

## Budgets

| measure | budget |
|---|---|
| Largest Contentful Paint (phone, 4G) | under 2.0 s |
| Cumulative Layout Shift | under 0.02 |
| Interaction to Next Paint | under 150 ms (in the lab, Total Blocking Time stands in for it) |
| Home page JavaScript, first load, compressed | under 160 kB, with no three.js or viewer code |
| The sky's deferred chunk, compressed | under 220 kB |
| Lighthouse, both themes, phone and desktop | Performance 95, Accessibility 100, Best Practices 100, SEO 100 |

`npm run lighthouse` measures every public page against these on a production build, and the
build itself fails when the first load or the sky's chunk passes its budget.

## Accessibility

WCAG 2.2 AA: landmarks, one heading 1 per page, every function by keyboard, visible focus, focus
trapped only in the menu, the lightbox, and the command palette (each closes with Escape), and
44 px targets. Decorative motion is hidden from assistive technology. axe runs on every route in
both themes, and text over the sky is checked for contrast from screenshots.

## Security

- Secrets live only in environment variables, never in the repository. The admin has no fallback
  credentials.
- Sign-in is rate limited; sessions are signed, http-only, secure, same-site cookies.
- Routes that change data check the session, the request's origin, and the body's shape.
- Uploads are checked by their bytes, not their names; SVG files are cleaned; models and
  documents are parsed with size and time limits.
- A Content Security Policy without `unsafe-eval`, no framing, HSTS, and a strict referrer and
  permissions policy. Embeds come only from YouTube and Vimeo.
- Tracked files and the build output are scanned for secrets.

## Checks

Before each commit: the content check and the lockfile check. In CI, on every push to `v3` and
every pull request to `main`: lint, types, unit tests, the content check, the production build with
its weight and secret checks, the build tests, Lighthouse CI against the budgets above, the
end-to-end and axe suite, and a secret scan of the new commits with a check that no commit message
holds an em or en dash.
