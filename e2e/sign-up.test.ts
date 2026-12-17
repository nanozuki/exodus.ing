import { test, expect, attachScreenshot } from './lib/fixtures';

const identityOwner = 'SELECT u.username FROM user_identity i JOIN "user" u ON u.id = i.user_id WHERE i.subject = $1';

test('Visitor with a new identity corrects a taken username and signs up', async ({ pendingSignUp, db }) => {
  const page = await pendingSignUp({
    subject: '7001',
    displayName: 'octo-github',
    username: 'octo-newcomer',
    name: 'Octo Newcomer',
    next: '/console/account',
  });

  await test.step('Open sign-up and see the provider suggestions', async (step) => {
    await page.goto('/auth/sign-up');
    await expect(page.locator('input[name^="username/"]')).toHaveValue('octo-newcomer');
    await expect(page.locator('input[name^="name/"]')).toHaveValue('Octo Newcomer');
    await attachScreenshot(step, page);
  });

  await test.step('Submit a taken username and report the conflict while keeping the input', async (step) => {
    await page.locator('input[name^="username/"]').fill('alice');
    await page.getByRole('button', { name: '注册', exact: true }).click();
    await expect(page.locator('input[name^="username/"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('用户名已存在', { exact: true })).toBeVisible();
    await expect(page.locator('input[name^="username/"]')).toHaveValue('alice');
    await expect(page.locator('input[name^="name/"]')).toHaveValue('Octo Newcomer');
    expect((await db.query(identityOwner, ['7001'])).rows).toEqual([]);
    await attachScreenshot(step, page);
  });

  await test.step('Submit an available username to create the account and return to the destination', async (step) => {
    await page.locator('input[name^="username/"]').fill('octo-joined');
    await page.getByRole('button', { name: '注册', exact: true }).click();
    await expect(page).toHaveURL('/console/account');
    await expect(page.getByText('octo-joined', { exact: true })).toBeVisible();
    await expect(page.getByText('绑定用户名：octo-github', { exact: true })).toBeVisible();
    expect((await db.query(identityOwner, ['7001'])).rows).toEqual([{ username: 'octo-joined' }]);
    await attachScreenshot(step, page);
  });

  await test.step('Reopen sign-up and land back on authentication because the session is spent', async (step) => {
    await page.goto('/auth/sign-up');
    await expect(page).toHaveURL('/auth');
    await attachScreenshot(step, page);
  });
});

test('Visitor cancels a pending sign-up', async ({ pendingSignUp, db }) => {
  const page = await pendingSignUp({ subject: '7002', username: 'octo-leaving' });

  await test.step('Cancel sign-up and return to authentication without creating an account', async (step) => {
    await page.goto('/auth/sign-up');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page).toHaveURL('/auth');
    expect((await db.query(identityOwner, ['7002'])).rows).toEqual([]);
    await attachScreenshot(step, page);
  });

  await test.step('Reopen sign-up and land back on authentication because the session is spent', async (step) => {
    await page.goto('/auth/sign-up');
    await expect(page).toHaveURL('/auth');
    await attachScreenshot(step, page);
  });
});

test('Visitor with an account leaves sign-up to sign in with another provider', async ({ pendingSignUp }) => {
  const page = await pendingSignUp({ subject: '7003', username: 'octo-mistaken', next: '/console/account' });

  await test.step('Leave sign-up and offer only the other providers while keeping the return destination', async (step) => {
    await page.goto('/auth/sign-up');
    await page.getByRole('link', { name: '使用其他方式登录', exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/auth' && url.searchParams.get('next') === '/console/account',
    );
    await expect(page.getByText('登录或注册', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /使用 .* 继续/ })).toHaveText([
      '使用 Telegram 继续',
      '使用 Google 继续',
    ]);
    await attachScreenshot(step, page);
  });
});

test('Visitor submits a sign-up page that another tab replaced', async ({ pendingSignUp, db }) => {
  const page = await pendingSignUp({ subject: '7004', username: 'octo-older' });
  const newer = await pendingSignUp({ subject: '7005', username: 'octo-newer' });

  await test.step('Open sign-up for the first pending identity', async (step) => {
    await page.goto('/auth/sign-up');
    await expect(page.locator('input[name^="username/"]')).toHaveValue('octo-older');
    await attachScreenshot(step, page);
  });

  await test.step('Another tab replaces the pending sign-up', async () => {
    await page.context().addCookies(await newer.context().cookies());
  });

  await test.step('Submit the older page and report the changed authorization without creating an account', async (step) => {
    await page.getByRole('button', { name: '注册', exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/auth' && url.searchParams.get('error') === 'changed');
    await expect(page.getByRole('alert')).toHaveText('授权信息已变更，请重试');
    expect((await db.query(identityOwner, ['7004'])).rows).toEqual([]);
    expect((await db.query(identityOwner, ['7005'])).rows).toEqual([]);
    await attachScreenshot(step, page);
  });

  await test.step('Reopen sign-up and see the newer pending sign-up', async (step) => {
    await page.goto('/auth/sign-up');
    await expect(page.locator('input[name^="username/"]')).toHaveValue('octo-newer');
    await attachScreenshot(step, page);
  });
});
