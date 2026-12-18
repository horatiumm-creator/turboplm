import { Button, Dropdown, Tooltip } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { articlesForRoute } from './registry';

/**
 * The help entry point in the app header.
 *
 * It is contextual on purpose. Help that is only ever "here is the index, go and find it"
 * makes the reader do the hardest part of the job — working out what the thing they are
 * looking at is called. This button already knows: it matches the current pathname against
 * every article's `appRoutes` and offers those first.
 *
 * Where nothing matches the current screen there is nothing to choose between, so the
 * button is a plain link to the help centre rather than a menu with one item in it.
 */
export default function HelpButton() {
  const location = useLocation();
  const navigate = useNavigate();
  const articles = articlesForRoute(location.pathname);

  const trigger = (
    <Button type="text" icon={<QuestionCircleOutlined />} aria-label="Help" />
  );

  if (articles.length === 0) {
    return (
      <Tooltip title="Help">
        <Button
          type="text"
          icon={<QuestionCircleOutlined />}
          aria-label="Help"
          onClick={() => navigate('/help')}
        />
      </Tooltip>
    );
  }

  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'header', label: 'Help for this page', type: 'group' as const },
          ...articles.map((article) => ({
            key: article.slug,
            label: article.title,
            onClick: () => navigate(`/help/${article.slug}`),
          })),
          { type: 'divider' as const },
          {
            key: 'all',
            label: 'All help articles',
            onClick: () => navigate('/help'),
          },
        ],
      }}
    >
      <Tooltip title="Help">{trigger}</Tooltip>
    </Dropdown>
  );
}
