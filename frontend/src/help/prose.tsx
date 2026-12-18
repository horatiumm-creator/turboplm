import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Tag, Typography, theme } from 'antd';
import { findArticle } from './registry';

/**
 * The building blocks an article may use — and the only ones.
 *
 * Writers do not reach for antd or for raw HTML directly. Two reasons, and neither is
 * tidiness for its own sake:
 *
 * 1. Dark mode. Every colour in here comes out of `theme.useToken()`, which follows the
 *    ThemeProvider. One hardcoded `#fafafa` in one article is a grey slab in dark mode that
 *    nobody notices until a customer sends a screenshot.
 * 2. Consistency of meaning. A reader learns within two articles that a bordered chip is a
 *    button they can click and a dashed one is a field they can type in. That only holds if
 *    every article marks them the same way, which is what <Btn> and <Field> are for.
 *
 * Anything an article genuinely cannot say with these belongs here as a new primitive, not
 * as an exception inside one article.
 */

/** Body text. The workhorse — most of an article is these. */
export function P({ children }: { children: ReactNode }) {
  return <Typography.Paragraph style={{ marginBottom: 12 }}>{children}</Typography.Paragraph>;
}

/**
 * Section heading. The page renders the article title as the h1, so these are the h2s
 * beneath it and <H3> the level below that. Do not skip a level to get a smaller size.
 *
 * The sizes are stepped down one token from what antd gives each level. An article's h1 is
 * already rendered at heading-2 size — a full 38px title is shouting inside an app — and
 * leaving h2 at its own heading-2 size made a section heading the same size as the title of
 * the page it was on, which reads as three separate articles rather than one with sections.
 */
export function H2({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <Typography.Title
      level={2}
      style={{ fontSize: token.fontSizeHeading3, marginTop: 28, marginBottom: 10 }}
    >
      {children}
    </Typography.Title>
  );
}

export function H3({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <Typography.Title
      level={3}
      style={{ fontSize: token.fontSizeHeading4, marginTop: 20, marginBottom: 8 }}
    >
      {children}
    </Typography.Title>
  );
}

/** Unordered list. Items are plain strings or inline JSX (a <Btn>, a <Link>). */
export function UL({ items }: { items: ReactNode[] }) {
  return (
    <ul style={{ margin: '0 0 12px', paddingLeft: 22 }}>
      {items.map((item, index) => (
        <li key={index} style={{ marginBottom: 6 }}>
          <Typography.Text>{item}</Typography.Text>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ordered list — for things that have an order but are not a procedure the reader is
 * carrying out right now. If they are following along in the app, use <Steps>.
 */
export function OL({ items }: { items: ReactNode[] }) {
  return (
    <ol style={{ margin: '0 0 12px', paddingLeft: 22 }}>
      {items.map((item, index) => (
        <li key={index} style={{ marginBottom: 6 }}>
          <Typography.Text>{item}</Typography.Text>
        </li>
      ))}
    </ol>
  );
}

/**
 * A numbered procedure. `title` is the action ("Open the Revisions tab"), `detail` is what
 * happens or what to watch for.
 *
 * Rolled by hand rather than using antd's Steps component, which is built for a wizard: it
 * greys out every step that is not the current one, and there is no current one when the
 * reader is the one doing the work.
 */
export function Steps({ items }: { items: { title: ReactNode; detail?: ReactNode }[] }) {
  const { token } = theme.useToken();
  return (
    <ol style={{ margin: '0 0 16px', padding: 0, listStyle: 'none' }}>
      {items.map((item, index) => (
        <li key={index} style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
          <span
            aria-hidden
            style={{
              flex: '0 0 auto',
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: token.colorPrimaryBg,
              color: token.colorPrimaryText,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: token.fontSizeSM,
              fontWeight: 600,
              lineHeight: 1,
            }}
          >
            {index + 1}
          </span>
          <div style={{ minWidth: 0 }}>
            <Typography.Text strong>{item.title}</Typography.Text>
            {item.detail !== undefined && (
              <div style={{ marginTop: 2 }}>
                <Typography.Text type="secondary">{item.detail}</Typography.Text>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Useful to know, but nothing goes wrong if it is skipped. */
export function Note({ children }: { children: ReactNode }) {
  return (
    <Alert
      type="info"
      showIcon
      style={{ marginBottom: 16 }}
      description={<Typography.Text>{children}</Typography.Text>}
    />
  );
}

/**
 * Something that will cost the reader time or data if they do not know it first: a rule the
 * backend refuses, an action that cannot be undone, a limit they will hit. Use it sparingly —
 * a page of warnings is a page nobody reads.
 */
export function Warn({ children }: { children: ReactNode }) {
  return (
    <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 16 }}
      description={<Typography.Text>{children}</Typography.Text>}
    />
  );
}

/**
 * A term of art, on first use. With children it defines the word inline:
 *   <Term word="eBOM">the parts list as designed</Term>
 * Without them it just marks the word so the reader can see it is being used precisely.
 */
/**
 * Emphasis, and a quoted system message.
 *
 * These exist because their absence was the actual cause of nine articles reaching for raw
 * <i>/<b>/<em>/<strong>. A writer who needs emphasis and finds no primitive will use HTML,
 * and then the rule "no raw HTML" is enforcing a gap rather than a standard. Adding the two
 * shapes that were genuinely needed is the fix; the rule stays.
 *
 * `Msg` is the more useful of the two. Most of that raw markup was wrapping a quoted error
 * string from the backend, and those deserve one consistent rendering: a reader who has just
 * been refused by the server is scanning for the sentence they saw, and it should look the
 * same everywhere it is quoted.
 */
export function Em({ children }: { children: ReactNode }) {
  return <Typography.Text italic>{children}</Typography.Text>;
}

export function Strong({ children }: { children: ReactNode }) {
  return <Typography.Text strong>{children}</Typography.Text>;
}

/** A message the product itself shows — an error, a refusal, a banner. Quoted verbatim. */
export function Msg({ children }: { children: ReactNode }) {
  return (
    <Typography.Text code style={{ fontSize: '0.92em' }}>
      {children}
    </Typography.Text>
  );
}

export function Term({ word, children }: { word: string; children?: ReactNode }) {
  return (
    <>
      <Typography.Text strong italic>
        {word}
      </Typography.Text>
      {children !== undefined && <Typography.Text> — {children}</Typography.Text>}
    </>
  );
}

/**
 * Where something lives in the UI, written the way the reader would walk to it:
 *   <Path>Parts &rsaquo; Revisions</Path>
 * Use the on-screen labels exactly, including their capitalisation.
 */
export function Path({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <span
      style={{
        padding: '1px 6px',
        borderRadius: token.borderRadiusSM,
        background: token.colorFillTertiary,
        color: token.colorTextSecondary,
        fontSize: '0.95em',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

/** A button the reader clicks. The text must match the button's label exactly. */
export function Btn({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <span
      style={{
        padding: '1px 7px',
        borderRadius: token.borderRadiusSM,
        border: `1px solid ${token.colorBorder}`,
        background: token.colorFillQuaternary,
        color: token.colorText,
        fontSize: '0.95em',
        fontWeight: 500,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

/** A field the reader types into. Dashed, so it reads differently from a <Btn> at a glance. */
export function Field({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <span
      style={{
        padding: '1px 7px',
        borderRadius: token.borderRadiusSM,
        border: `1px dashed ${token.colorBorder}`,
        color: token.colorTextSecondary,
        fontSize: '0.95em',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

/**
 * A workspace role, where an action is limited to one. Written as the app writes it in
 * Admin › Users: <Role>ADMIN</Role>, <Role>ENGINEER</Role>, <Role>VIEWER</Role>.
 */
export function Role({ children }: { children: string }) {
  const colors: Record<string, string> = {
    ADMIN: 'gold',
    ENGINEER: 'blue',
    VIEWER: 'default',
  };
  return (
    <Tag color={colors[children.toUpperCase()] ?? 'default'} style={{ marginInlineEnd: 0 }}>
      {children}
    </Tag>
  );
}

/**
 * A link into the app itself, e.g. <Link to="/parts">the parts list</Link>.
 *
 * A bare router link, not one wrapped in Typography.Link — that renders its own anchor, and
 * an anchor inside an anchor is invalid HTML that the browser silently unnests. antd's own
 * reset styles plain anchors with the link colour, which is what the rest of the app relies
 * on too.
 */
export function Link({ to, children }: { to: string; children: ReactNode }) {
  return <RouterLink to={to}>{children}</RouterLink>;
}

/**
 * Related reading, at the foot of an article.
 *
 * Slugs that do not resolve are dropped rather than rendered as dead links: articles land
 * one at a time, and a cross-reference written before its target exists should degrade
 * quietly instead of sending the reader to a "not found" page.
 *
 * (This imports the registry, which imports the articles, which import this file. That
 * cycle is fine — `findArticle` is only called while rendering, long after every module has
 * finished evaluating.)
 */
export function SeeAlso({ slugs }: { slugs: string[] }) {
  const { token } = theme.useToken();
  const articles = slugs.map(findArticle).filter((a): a is NonNullable<typeof a> => Boolean(a));
  if (articles.length === 0) return <></>;
  return (
    <div
      style={{
        marginTop: 32,
        paddingTop: 16,
        borderTop: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      <Typography.Text type="secondary" strong style={{ fontSize: token.fontSizeSM }}>
        See also
      </Typography.Text>
      <ul style={{ margin: '8px 0 0', paddingLeft: 22 }}>
        {articles.map((article) => (
          <li key={article.slug} style={{ marginBottom: 4 }}>
            <RouterLink to={`/help/${article.slug}`}>{article.title}</RouterLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
