import { test, expect, attachScreenshot } from './lib/fixtures';
import { articleContent, publishMarkdown } from './lib/journeys';
import { setTimeout as delay } from 'node:timers/promises';

test('Author publishes and edits a Markdown article', async ({ actor }) => {
  const page = await actor('alice');
  let path: string;
  const source = '# A new Markdown journey\n\nA **formatted** first body.';

  await test.step('Create, preview, and publish a Markdown article and view it on its detail page', async (step) => {
    await page.goto('/u/@alice');
    await page.getByRole('link', { name: '新文章', exact: true }).click();
    await page.getByRole('link', { name: '创建 Markdown 文章', exact: true }).click();
    path = await publishMarkdown(
      page,
      'A new Markdown journey',
      'A **formatted** first body.',
      'A formatted first body.',
    );
    await articleContent(page, 'A new Markdown journey', 'A formatted first body.');
    await expect(page.getByRole('article').getByRole('link', { name: 'Alice', exact: true })).toHaveAttribute(
      'href',
      '/u/@alice',
    );
    await attachScreenshot(step, page);
  });

  await test.step('Reload, reopen the saved Markdown source, and persist an edit', async (step) => {
    await page.reload();
    await articleContent(page, 'A new Markdown journey', 'A formatted first body.');
    await page.getByRole('link', { name: '编辑', exact: true }).first().click();
    await expect(page.getByRole('textbox')).toHaveValue(source);
    const editedPath = await publishMarkdown(
      page,
      'Revised Markdown journey',
      'The **revised** body persists.',
      'The revised body persists.',
    );
    expect(editedPath).toBe(path);
    await articleContent(page, 'Revised Markdown journey', 'The revised body persists.');
    await page.reload();
    await articleContent(page, 'Revised Markdown journey', 'The revised body persists.');
    await attachScreenshot(step, page);
  });

  await test.step('Visit the homepage and author profile and find the updated title without the old one', async (step) => {
    for (const [list, name] of [
      ['/', 'homepage'],
      ['/u/@alice', 'author-profile'],
    ]) {
      await page.goto(list);
      await expect(page.getByRole('link', { name: 'Revised Markdown journey', exact: true })).toHaveAttribute(
        'href',
        path!,
      );
      await expect(page.getByRole('link', { name: 'A new Markdown journey', exact: true })).toHaveCount(0);
      await attachScreenshot(step, page, name);
    }
  });
});

test('Author corrects invalid Markdown before publishing', async ({ actor, db }) => {
  const page = await actor('alice');
  const before = (await db.query('SELECT count(*) FROM article')).rows[0].count;

  await test.step('Enter Markdown without a title and keep publishing disabled with validation guidance', async (step) => {
    await page.goto('/a/new/edit?contentType=markdown');
    await page.getByRole('textbox').fill('This body is missing its required title.');
    await expect(page.getByText('缺少标题', { exact: true })).toBeVisible();
    await expect(page.getByText('标题为第一个一级标题', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '发布', exact: true })).toBeDisabled();
    expect((await db.query('SELECT count(*) FROM article')).rows[0].count).toBe(before);
    await attachScreenshot(step, page);
  });

  await test.step('Add the required title, publish, and persist the corrected article after reloading', async (step) => {
    await publishMarkdown(page, 'Corrected Markdown title', 'This body is missing its required title.');
    await articleContent(page, 'Corrected Markdown title', 'This body is missing its required title.');
    await page.reload();
    await articleContent(page, 'Corrected Markdown title', 'This body is missing its required title.');
    await attachScreenshot(step, page);
  });
});

test('Author verifies a domain to publish and edit an external article', async ({ actor, db }) => {
  const page = await actor('alice');
  const url = 'https://crows.moe/e2e-original';
  const before = (await db.query('SELECT count(*) FROM article')).rows[0].count;

  await test.step('Submit an external article with a nonmatching verification code and fail without creating an article', async (step) => {
    await page.goto('/a/new/edit');
    await page.getByRole('link', { name: '链接外部文章', exact: true }).click();
    await page.locator('input[name^="url/"]').fill(url);
    await page.locator('input[name^="title/"]').fill('Verified external journey');
    await expect(
      page.getByText('提交前，请确保你为域名 crows.moe 设置了 TXT 类型的 DNS 记录：', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('exodus-site-verification=verify_alice', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '发布', exact: true }).click();
    await expect(page.getByText('无法验证站点所有权，请按照说明添加 TXT 记录后重试', { exact: false })).toBeVisible();
    await expect(page.locator('input[name^="url/"]')).toHaveValue(url);
    await expect(page.locator('input[name^="title/"]')).toHaveValue('Verified external journey');
    expect((await db.query('SELECT count(*) FROM article')).rows[0].count).toBe(before);
    await attachScreenshot(step, page);
  });

  await test.step('Match the DNS TXT record, reload, and publish the external article', async (step) => {
    await db.query('UPDATE "user" SET verify_code = $1 WHERE username = $2', [
      'g8nlb5qg59n11wh6f7bpgnqc9wb2muaq',
      'alice',
    ]);
    await page.reload();
    await page.locator('input[name^="url/"]').fill(url);
    await page.locator('input[name^="title/"]').fill('Verified external journey');
    await page.getByRole('button', { name: '发布', exact: true }).click();
    await expect(page).toHaveURL(/\/a\/[^/?#]+$/);
    await articleContent(page, 'Verified external journey');
    await expect(page.getByRole('link', { name: '阅读原文' })).toHaveAttribute('href', url);
    await page.reload();
    await articleContent(page, 'Verified external journey');
    await expect(page.getByRole('link', { name: '阅读原文' })).toHaveAttribute('href', url);
    await attachScreenshot(step, page);
  });

  await test.step('Reject a duplicate title during edit, then save and persist the revised title and URL', async (step) => {
    await page.getByRole('link', { name: '编辑', exact: true }).click();
    await expect(page.locator('input[name^="url/"]')).toHaveValue(url);
    await expect(page.locator('input[name^="title/"]')).toHaveValue('Verified external journey');
    await page.locator('input[name^="url/"]').fill('https://crows.moe/e2e-revised');
    const duplicateTitle = (
      await db.query('SELECT title FROM article WHERE user_id = $1 AND title != $2 LIMIT 1', [
        'user_author_1',
        'Verified external journey',
      ])
    ).rows[0].title;
    await page.locator('input[name^="title/"]').fill(duplicateTitle);
    await page.getByRole('button', { name: '发布', exact: true }).click();
    await expect(page.locator('input[name^="title/"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('你已经发布过同名文章', { exact: true })).toBeVisible();
    await expect(page.locator('input[name^="url/"]')).toHaveValue('https://crows.moe/e2e-revised');
    await attachScreenshot(step, page, 'duplicate-title-error');
    await page.locator('input[name^="title/"]').fill('Revised external journey');
    await page.getByRole('button', { name: '发布', exact: true }).click();
    await articleContent(page, 'Revised external journey');
    await expect(page.getByRole('link', { name: '阅读原文' })).toHaveAttribute('href', 'https://crows.moe/e2e-revised');
    await page.reload();
    await articleContent(page, 'Revised external journey');
    await expect(page.getByRole('link', { name: '阅读原文' })).toHaveAttribute('href', 'https://crows.moe/e2e-revised');
    await attachScreenshot(step, page, 'revised-article');
  });
});

test('Author creates and follows nested article responses', async ({ actor }) => {
  const page = await actor('alice');
  let first: string;
  let second: string;

  await test.step('Publish a response to an article and link parent and child in both directions', async (step) => {
    await page.goto('/a/A06');
    await page.locator('#reply-section').getByRole('link', { name: '回应', exact: true }).click();
    await page.getByRole('link', { name: '创建 Markdown 文章', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Sample Article 06', exact: true })).toHaveAttribute('href', '/a/A06');
    first = await publishMarkdown(page, 'First response journey', 'Responding to the original.');
    await expect(
      page.getByRole('article').getByRole('link', { name: 'Sample Article 06', exact: true }),
    ).toHaveAttribute('href', '/a/A06');
    await page.getByRole('article').getByRole('link', { name: 'Sample Article 06', exact: true }).click();
    await expect(page.getByRole('link', { name: 'First response journey', exact: true })).toHaveAttribute(
      'href',
      first,
    );
    await expect(page.getByRole('heading', { name: '回应文章 1', exact: true })).toBeVisible();
    // Delay the destination's queries so old-page controls remain visible during the transition.
    const remoteQueries = '**/_app/remote/**';
    await page.route(remoteQueries, async (route) => {
      await delay(250);
      await route.continue();
    });
    await page.getByRole('link', { name: 'First response journey', exact: true }).click();
    await expect(page).toHaveURL(first);
    await articleContent(page, 'First response journey', 'Responding to the original.');
    await page.unroute(remoteQueries);
    await attachScreenshot(step, page);
  });

  await test.step('Publish a nested response and keep direct parent links and counts consistent after reloading', async (step) => {
    await page.locator('#reply-section').getByRole('link', { name: '回应', exact: true }).click();
    await page.getByRole('link', { name: '创建 Markdown 文章', exact: true }).click();
    await expect(page.getByRole('link', { name: 'First response journey', exact: true })).toHaveAttribute(
      'href',
      first!,
    );
    second = await publishMarkdown(page, 'Nested response journey', 'Responding to the first response.');
    await expect(
      page.getByRole('article').getByRole('link', { name: 'First response journey', exact: true }),
    ).toHaveAttribute('href', first!);
    await page.getByRole('article').getByRole('link', { name: 'First response journey', exact: true }).click();
    await expect(page).toHaveURL(first!);
    await articleContent(page, 'First response journey', 'Responding to the original.');
    await expect(page.getByRole('link', { name: 'Nested response journey', exact: true })).toHaveAttribute(
      'href',
      second,
    );
    await expect(page.getByRole('heading', { name: '回应文章 1', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('link', { name: 'Nested response journey', exact: true })).toHaveAttribute(
      'href',
      second,
    );
    await expect(page.getByRole('heading', { name: '回应文章 1', exact: true })).toBeVisible();
    await page.getByRole('article').getByRole('link', { name: 'Sample Article 06', exact: true }).click();
    await expect(page).toHaveURL('/a/A06');
    await page.reload();
    await expect(page.getByRole('heading', { name: '回应文章 1', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'First response journey', exact: true })).toHaveAttribute(
      'href',
      first!,
    );
    await expect(page.getByRole('link', { name: 'Nested response journey', exact: true })).toHaveCount(0);
    await page.goto(second);
    await page.reload();
    await expect(
      page.getByRole('article').getByRole('link', { name: 'First response journey', exact: true }),
    ).toHaveAttribute('href', first!);
    await attachScreenshot(step, page);
  });
});
