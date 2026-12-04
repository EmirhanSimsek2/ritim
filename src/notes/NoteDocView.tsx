import { Fragment, type ReactNode } from 'react';
import { isSafeHttpsUrl } from './detail';

type DocMark = {
  type?: unknown;
  attrs?: Record<string, unknown>;
};

type DocNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
  text?: unknown;
  marks?: unknown;
};

const MAX_DEPTH = 40;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function renderTextWithMarks(text: string, marks: unknown, key: string): ReactNode {
  if (!Array.isArray(marks) || marks.length === 0) return text;
  let element: ReactNode = text;
  const list = marks.filter(isObject) as DocMark[];

  if (list.some((mark) => mark.type === 'code')) {
    element = <code className="note-doc-inline-code">{element}</code>;
  }

  for (const mark of list) {
    if (mark.type === 'code') continue;
    if (mark.type === 'bold' || mark.type === 'strong') {
      element = <strong>{element}</strong>;
    } else if (mark.type === 'italic' || mark.type === 'em') {
      element = <em>{element}</em>;
    } else if (mark.type === 'strike') {
      element = <s>{element}</s>;
    } else if (mark.type === 'link') {
      const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href.trim() : '';
      if (isSafeHttpsUrl(href)) {
        element = (
          <a href={href} target="_blank" rel="noopener noreferrer" className="note-doc-link">
            {element}
          </a>
        );
      }
    }
  }
  return <Fragment key={key}>{element}</Fragment>;
}

function renderInlineNodes(nodes: unknown, prefix: string, depth: number): ReactNode[] {
  if (!Array.isArray(nodes) || depth > MAX_DEPTH) return [];
  const out: ReactNode[] = [];
  nodes.forEach((child, index) => {
    if (!isObject(child)) return;
    const node = child as DocNode;
    const key = `${prefix}-${index}`;
    if (node.type === 'text' && typeof node.text === 'string') {
      out.push(renderTextWithMarks(node.text, node.marks, key));
    } else if (node.type === 'hardBreak') {
      out.push(<br key={key} />);
    } else if (Array.isArray(node.content)) {
      out.push(...renderInlineNodes(node.content, key, depth + 1));
    }
  });
  return out;
}

function renderBlockNodes(nodes: unknown, prefix: string, depth: number): ReactNode[] {
  if (!Array.isArray(nodes) || depth > MAX_DEPTH) return [];
  const out: ReactNode[] = [];

  nodes.forEach((child, index) => {
    if (!isObject(child)) return;
    const node = child as DocNode;
    const key = `${prefix}-${index}`;

    if (node.type === 'heading') {
      const rawLevel = typeof node.attrs?.level === 'number' ? Math.trunc(node.attrs.level) : 2;
      const level = Math.min(4, Math.max(1, rawLevel));
      const inline = renderInlineNodes(node.content, key, depth + 1);
      if (inline.length === 0) return;
      if (level === 1) out.push(<h3 key={key} className="note-doc-h1">{inline}</h3>);
      else if (level === 2) out.push(<h3 key={key} className="note-doc-h2">{inline}</h3>);
      else out.push(<h4 key={key} className="note-doc-h3">{inline}</h4>);
      return;
    }

    if (node.type === 'paragraph') {
      const inline = renderInlineNodes(node.content, key, depth + 1);
      if (inline.length === 0) return;
      out.push(<p key={key}>{inline}</p>);
      return;
    }

    if (node.type === 'bulletList' && Array.isArray(node.content)) {
      const items = node.content
        .map((item, idx) =>
          isObject(item) ? (
            <li key={`${key}-${idx}`}>
              {renderBlockNodes((item as DocNode).content, `${key}-${idx}`, depth + 1)}
            </li>
          ) : null,
        )
        .filter(Boolean);
      if (items.length > 0) out.push(<ul key={key} className="note-doc-list">{items}</ul>);
      return;
    }

    if (node.type === 'orderedList' && Array.isArray(node.content)) {
      const start =
        typeof node.attrs?.start === 'number' && Number.isInteger(node.attrs.start) && node.attrs.start > 0
          ? node.attrs.start
          : undefined;
      const items = node.content
        .map((item, idx) =>
          isObject(item) ? (
            <li key={`${key}-${idx}`}>
              {renderBlockNodes((item as DocNode).content, `${key}-${idx}`, depth + 1)}
            </li>
          ) : null,
        )
        .filter(Boolean);
      if (items.length > 0) {
        out.push(
          <ol key={key} className="note-doc-list" start={start}>
            {items}
          </ol>,
        );
      }
      return;
    }

    if (node.type === 'taskList' && Array.isArray(node.content)) {
      const items = node.content
        .map((item, idx) => {
          if (!isObject(item)) return null;
          const task = item as DocNode;
          const checked = task.attrs?.checked === true;
          return (
            <li key={`${key}-${idx}`} className={checked ? 'done' : undefined}>
              <input
                type="checkbox"
                checked={checked}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
              />
              <div className="note-doc-task-body">
                {renderBlockNodes(task.content, `${key}-${idx}`, depth + 1)}
              </div>
            </li>
          );
        })
        .filter(Boolean);
      if (items.length > 0) out.push(<ul key={key} className="note-doc-tasks">{items}</ul>);
      return;
    }

    if (node.type === 'codeBlock') {
      const lang = typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : '';
      const code = Array.isArray(node.content)
        ? node.content
            .map((part) =>
              isObject(part) && typeof (part as DocNode).text === 'string'
                ? String((part as DocNode).text)
                : '',
            )
            .join('')
        : '';
      out.push(
        <div key={key} className="note-doc-code-wrap">
          {lang && <span className="note-doc-code-lang">{lang}</span>}
          <pre className="note-doc-code">
            <code>{code}</code>
          </pre>
        </div>,
      );
      return;
    }

    if (node.type === 'blockquote') {
      const inner = renderBlockNodes(node.content, key, depth + 1);
      if (inner.length > 0) {
        out.push(
          <blockquote key={key} className="note-doc-quote">
            {inner}
          </blockquote>,
        );
      }
      return;
    }

    if (node.type === 'horizontalRule') {
      out.push(<hr key={key} className="note-doc-hr" />);
      return;
    }

    if (Array.isArray(node.content)) {
      out.push(...renderBlockNodes(node.content, key, depth + 1));
    }
  });

  return out;
}

type Props = {
  doc: unknown;
  text: string;
  emptyLabel: string;
};

export default function NoteDocView({ doc, text, emptyLabel }: Props) {
  const blocks =
    isObject(doc) && (doc as DocNode).type === 'doc'
      ? renderBlockNodes((doc as DocNode).content, 'doc', 0)
      : [];

  if (blocks.length > 0) {
    return <div className="notes-detail-body note-doc-content">{blocks}</div>;
  }

  if (text.trim()) {
    return (
      <div className="notes-detail-body">
        <p>{text}</p>
      </div>
    );
  }

  return (
    <div className="notes-detail-body">
      <p className="muted">{emptyLabel}</p>
    </div>
  );
}
