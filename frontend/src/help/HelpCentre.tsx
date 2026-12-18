import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Empty, Grid, Input, Result, Space, Typography, theme } from 'antd';
import { ArrowLeftOutlined, SearchOutlined } from '@ant-design/icons';
import type { HelpArticle } from './types';
import { HELP_ARTICLES, HELP_GROUPS, findArticle, searchArticles } from './registry';

/**
 * The /help page: a list of articles on the left, one article on the right.
 *
 * Everything here is client-side. There is no help endpoint and no content fetch — the
 * articles are modules in the bundle, so search answers instantly and the page works for a
 * user whose session has just expired, which is exactly when somebody goes looking for help.
 *
 * Colours come from `theme.useToken()` throughout. The page inherits whatever ThemeProvider
 * resolved, and a hardcoded colour here would be the one thing on screen that ignored it.
 */

/** One group's worth of links in the left rail. */
function GroupNav({ articles, currentSlug }: { articles: HelpArticle[]; currentSlug?: string }) {
  const { token } = theme.useToken();
  return (
    <ul style={{ listStyle: 'none', margin: '4px 0 16px', padding: 0 }}>
      {articles.map((article) => {
        const active = article.slug === currentSlug;
        return (
          <li key={article.slug} style={{ marginBottom: 2 }}>
            <Link
              to={`/help/${article.slug}`}
              style={{
                display: 'block',
                padding: '5px 10px',
                borderRadius: token.borderRadiusSM,
                // The active row is tinted rather than merely coloured: in a list of links
                // that are all blue, colour alone does not say which one you are reading.
                background: active ? token.colorPrimaryBg : 'transparent',
                color: active ? token.colorPrimaryText : token.colorText,
                fontWeight: active ? 600 : 400,
              }}
            >
              {article.title}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Sidebar({ currentSlug }: { currentSlug?: string }) {
  const { token } = theme.useToken();
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchArticles(query), [query]);
  const searching = query.trim().length > 0;

  return (
    <div>
      <Input
        allowClear
        prefix={<SearchOutlined />}
        placeholder="Search help"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={{ marginBottom: 12 }}
      />
      {searching ? (
        results.length === 0 ? (
          <Typography.Text type="secondary">No articles match “{query.trim()}”.</Typography.Text>
        ) : (
          <GroupNav articles={results} currentSlug={currentSlug} />
        )
      ) : (
        HELP_GROUPS.map((group) => {
          const articles = HELP_ARTICLES.filter((a) => a.group === group.key).sort((a, b) =>
            a.title.localeCompare(b.title)
          );
          // Groups with nothing in them are dropped rather than shown empty — the writers
          // fill these in one at a time, and an empty heading reads as a broken page.
          if (articles.length === 0) return null;
          return (
            <div key={group.key}>
              <Typography.Text
                type="secondary"
                strong
                style={{ fontSize: token.fontSizeSM, textTransform: 'uppercase', letterSpacing: 0.4 }}
              >
                {group.label}
              </Typography.Text>
              <GroupNav articles={articles} currentSlug={currentSlug} />
            </div>
          );
        })
      )}
    </div>
  );
}

/** The landing page: every group, its blurb, and its articles with their summaries. */
function HelpIndex() {
  const { token } = theme.useToken();
  const groups = HELP_GROUPS.map((group) => ({
    ...group,
    articles: HELP_ARTICLES.filter((a) => a.group === group.key).sort((a, b) =>
      a.title.localeCompare(b.title)
    ),
  })).filter((group) => group.articles.length > 0);

  return (
    <div>
      <Typography.Title level={1} style={{ fontSize: token.fontSizeHeading2, marginTop: 0 }}>
        Help
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        Written for the person doing the work. Each article covers one screen or one idea, and
        says what the tool actually does — including where it will refuse.
      </Typography.Paragraph>
      {groups.length === 0 && <Empty description="No help articles yet" />}
      {groups.map((group) => (
        <div key={group.key} style={{ marginTop: 28 }}>
          {/* One token below the page title, for the same reason <H2> in prose.tsx is. */}
          <Typography.Title level={2} style={{ fontSize: token.fontSizeHeading3, marginBottom: 2 }}>
            {group.label}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 10 }}>
            {group.blurb}
          </Typography.Paragraph>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {group.articles.map((article) => (
              <li
                key={article.slug}
                style={{
                  padding: '10px 0',
                  borderTop: `1px solid ${token.colorBorderSecondary}`,
                }}
              >
                <Link to={`/help/${article.slug}`}>{article.title}</Link>
                <div>
                  <Typography.Text type="secondary">{article.summary}</Typography.Text>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ArticleView({ article }: { article: HelpArticle }) {
  const { token } = theme.useToken();
  const group = HELP_GROUPS.find((g) => g.key === article.group);
  return (
    // Capped, not full-bleed. A 1400px-wide line of prose is measurably harder to read than a
    // ~75-character one, and the app's own Content already gives us the outer width.
    <article style={{ maxWidth: 760 }}>
      <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
        {group?.label ?? article.group}
      </Typography.Text>
      <Typography.Title level={1} style={{ fontSize: token.fontSizeHeading2, marginTop: 4 }}>
        {article.title}
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ fontSize: token.fontSizeLG }}>
        {article.summary}
      </Typography.Paragraph>
      {article.body()}
    </article>
  );
}

export default function HelpCentre() {
  const { slug } = useParams<{ slug: string }>();
  const screens = Grid.useBreakpoint();
  const { token } = theme.useToken();
  const article = slug ? findArticle(slug) : undefined;

  const main = slug ? (
    article ? (
      <ArticleView article={article} />
    ) : (
      <Result
        status="404"
        title="No such help article"
        subTitle={`Nothing is filed under “${slug}”. It may have been renamed.`}
        extra={<Link to="/help">Back to help</Link>}
      />
    )
  ) : (
    <HelpIndex />
  );

  /*
   * Below the `md` breakpoint the two columns become one screen at a time: the list, or the
   * article you picked from it. Stacking them instead would put a full index above every
   * article and push the text the reader asked for off the bottom of a phone.
   */
  if (!screens.md) {
    return slug ? (
      <div>
        <Space style={{ marginBottom: 12 }}>
          <ArrowLeftOutlined />
          <Link to="/help">All help articles</Link>
        </Space>
        {main}
      </div>
    ) : (
      <div>
        <Typography.Title level={1} style={{ fontSize: token.fontSizeHeading2, marginTop: 0 }}>
          Help
        </Typography.Title>
        <Sidebar />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', gap: 32, alignItems: 'flex-start' }}>
      <nav
        aria-label="Help articles"
        style={{
          flex: '0 0 240px',
          width: 240,
          // Sticky, so the list of articles stays reachable while reading a long one. 88px
          // clears the app header, which is fixed at the top of every signed-in page.
          position: 'sticky',
          top: 24,
          maxHeight: 'calc(100vh - 88px)',
          overflowY: 'auto',
          paddingRight: 8,
          borderRight: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Sidebar currentSlug={slug} />
      </nav>
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>{main}</div>
    </div>
  );
}
