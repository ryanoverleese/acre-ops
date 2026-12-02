import type { FieldNameLink } from '@/lib/field-retirement';

function names(links: FieldNameLink[]) {
  return links.map((link, index) => (
    <span key={link.id}>
      {index > 0 ? ', ' : null}
      <a href={`/fields/${link.id}`}>{link.name}</a>
    </span>
  ));
}

/** One line on a field record: where it came from, or where it went. */
export default function FieldMergeLine({
  mergedFrom = [],
  mergedInto = null,
}: {
  mergedFrom?: FieldNameLink[];
  mergedInto?: FieldNameLink | null;
}) {
  if (mergedInto) {
    return (
      <p className="field-merge-line">
        Merged into {names([mergedInto])}
      </p>
    );
  }
  if (mergedFrom.length > 0) {
    return (
      <p className="field-merge-line">
        Merged from {names(mergedFrom)}
      </p>
    );
  }
  return null;
}
