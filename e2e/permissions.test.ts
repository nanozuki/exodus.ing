import { test, expect } from './lib/fixtures';
import { articleContent, restricted } from './lib/journeys';

test('Visitor receives authentication guidance for protected actions', async ({ page }) => {
  await test.step('Attempt to bookmark an article and redirect to authentication with the article as return destination', async () => {
    await page.goto('/a/A25');
    await page.getByRole('button', { name: '收藏 3', exact: true }).first().click();
    await expect(page).toHaveURL((url) => url.pathname === '/auth' && url.searchParams.get('next') === '/a/A25');
  });

  await test.step('Follow the comment sign-in link and keep the comment section as return destination', async () => {
    await page.goto('/a/A25');
    await page.locator('#comment-section').getByRole('link', { name: '登录或注册', exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/auth' && url.searchParams.get('next') === '/a/A25#comment-section',
    );
  });

  await test.step('Visit account settings directly and redirect to authentication', async () => {
    await page.goto('/console/account');
    await expect(page).toHaveURL('/auth?next=%2Fconsole%2Faccount');
  });

  await test.step('Visit article creation directly and restrict access', async () => {
    await page.goto('/a/new/edit');
    await restricted(page);
  });

  await test.step('Open authentication and show the sign-in providers without a sign-up button', async () => {
    await page.goto('/auth');
    await expect(page.getByRole('link', { name: '登录或注册', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '使用 Google 继续', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '使用 GitHub 继续', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '使用 Telegram 继续', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /注册/ })).toHaveCount(0);
  });
});

test("Reader and author cannot edit another author's article", async ({ actor, db }) => {
  const reader = await actor('carol');
  const author = await actor('bob');
  const original = (
    await db.query<{ title: string; content: string }>('SELECT title, content FROM article WHERE id = $1', ['A25'])
  ).rows[0];

  await test.step('As a reader, view the article without author controls and stay blocked from author pages', async () => {
    await reader.goto('/a/A25');
    await expect(reader.getByRole('link', { name: '编辑', exact: true })).toHaveCount(0);
    await expect(reader.locator('#reply-section').getByRole('link', { name: '回应', exact: true })).toHaveCount(0);
    await reader.goto('/a/new/edit');
    await restricted(reader);
    await reader.goto('/console/invites');
    await expect(reader).toHaveURL('/console/profile');
    await expect(reader.getByRole('button', { name: /^创建邀请码/ })).toHaveCount(0);
    await expect(reader.getByRole('link', { name: '邀请', exact: true })).toHaveCount(0);
  });

  await test.step('As another author, view the article without edit access and leave the original unchanged', async () => {
    await author.goto('/a/A25');
    await expect(author.getByRole('link', { name: '编辑', exact: true })).toHaveCount(0);
    await author.goto('/a/A25/edit');
    await restricted(author);
    expect((await db.query('SELECT title, content FROM article WHERE id = $1', ['A25'])).rows[0]).toEqual(original);
    await reader.goto('/a/A25');
    await reader.reload();
    await articleContent(reader, original.title);
  });
});

test('User signs out and loses authenticated access', async ({ actor }) => {
  const page = await actor('alice');

  await test.step('Open account settings and see the signed-in user and author navigation', async () => {
    await page.goto('/console/account');
    await expect(page.getByText('alice', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Alice', exact: true })).toHaveAttribute('href', '/u/@alice');
    await expect(page.getByRole('link', { name: '邀请', exact: true })).toBeVisible();
  });

  await test.step('Sign out and remain signed out after reloading', async () => {
    await page.getByRole('link', { name: 'Alice', exact: true }).click();
    await page.getByRole('button', { name: '登出', exact: true }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('link', { name: '登录或注册', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('link', { name: '登录或注册', exact: true })).toBeVisible();
  });

  await test.step('Revisit account settings and redirect to authentication', async () => {
    await page.goto('/console/account');
    await expect(page).toHaveURL('/auth?next=%2Fconsole%2Faccount');
  });

  await test.step('Revisit an article and show sign-in guidance instead of the comment editor', async () => {
    await page.goto('/a/A25');
    await expect(page.getByText('登录后方可评论', { exact: true })).toBeVisible();
    await expect(page.locator('#comment-section').getByRole('link', { name: '登录或注册', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
  });
});
