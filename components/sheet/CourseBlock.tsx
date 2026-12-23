import { hasText } from '@/lib/format';
import type { LinkResolver } from '@/lib/links';
import { UI } from '@/lib/strings';
import type { Course, Project } from '@/lib/types';
import { LinksCell } from './TitleBlock';

/**
 * The title block of a lab or coursework page (ARCHITECTURE_R4.md 4.2): the course, its code and term
 * side by side, the tools, and the page's links when it has any, and nothing else, so the page opens
 * on the work. It is drawn as TitleBlock is and takes that block's cell names, by which the printed
 * sheet lays it out (app/print.css).
 */
export default function CourseBlock({
  course,
  links,
  resolveLink,
  rail = false,
}: {
  course: Course;
  links: Project['links'];
  resolveLink: LinkResolver;
  rail?: boolean;
}) {
  const tools = (course.tools ?? []).filter(hasText);
  return (
    <dl className={rail ? 'ar-tb ar-tb--rail' : 'ar-tb'}>
      <div className="ar-tb__cell ar-tb__cell--project ar-tb__cell--wide">
        <dt>{UI.labs.course}</dt>
        <dd>{course.title}</dd>
      </div>
      <div className="ar-tb__cell ar-tb__cell--dates">
        <dt>{UI.labs.code}</dt>
        <dd>{course.code}</dd>
      </div>
      <div className="ar-tb__cell ar-tb__cell--status ar-tb__cell--end">
        <dt>{UI.labs.term}</dt>
        <dd>{course.term}</dd>
      </div>
      {tools.length > 0 ? (
        <div className="ar-tb__cell ar-tb__cell--role ar-tb__cell--wide">
          <dt>{UI.labs.tools}</dt>
          <dd>{tools.join(', ')}</dd>
        </div>
      ) : null}
      <LinksCell links={links} resolveLink={resolveLink} />
    </dl>
  );
}
