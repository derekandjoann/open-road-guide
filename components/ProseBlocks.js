import { Fragment } from 'react';
import { parseInlineLinks } from '../lib/parseInlineLinks';

// Renders a written piece stored as plain text: blank lines split paragraphs,
// "## " starts a heading, **words** are bold, [text](url) is a link, and a
// last block that begins "Sources: " is set as the credit line.
function inline(text, hidden) {
  return text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
    /^\*\*[^*]+\*\*$/.test(part) ? (
      <strong key={i}>{parseInlineLinks(part.slice(2, -2), hidden)}</strong>
    ) : (
      <Fragment key={i}>{parseInlineLinks(part, hidden)}</Fragment>
    )
  );
}

export default function ProseBlocks({ text, headingStyle, textStyle, sourceStyle, hidden }) {
  const blocks = (text || '')
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocks.map((b, i) => {
    if (b.startsWith('## ')) {
      return (
        <h2 key={i} style={headingStyle}>
          {b.slice(3)}
        </h2>
      );
    }
    return (
      <p key={i} style={b.startsWith('Sources: ') ? sourceStyle || textStyle : textStyle}>
        {inline(b, hidden)}
      </p>
    );
  });
}
