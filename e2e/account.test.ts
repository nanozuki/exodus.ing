import { test, expect, attachScreenshot } from './lib/fixtures';

test('User updates profile and account identity', async ({ actor }) => {
  const page = await actor('carol');

  await test.step('Save a display name and Markdown biography and persist them on the public profile', async (step) => {
    await page.goto('/console/profile');
    await page.locator('input[name^="name/"]').fill('Carol Updated');
    await page.locator('textarea[name^="aboutMe/"]').fill('A **reader** biography with [Exodus](https://exodus.ing).');
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.locator('input[name^="name/"]')).toHaveValue('Carol Updated');
    await expect(page.getByRole('link', { name: 'Carol Updated', exact: true })).toBeVisible();
    await page.goto('/u/@carol');
    await expect(page.getByRole('heading', { name: 'Carol Updated', exact: true })).toBeVisible();
    await expect(page.getByRole('article').getByRole('link', { name: 'Exodus', exact: true })).toHaveAttribute(
      'href',
      'https://exodus.ing',
    );
    await expect(page.getByRole('article').getByRole('strong')).toHaveText('reader');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Carol Updated', exact: true })).toBeVisible();
    await expect(page.getByRole('article').getByText('A reader biography with Exodus.', { exact: true })).toBeVisible();
    await attachScreenshot(step, page);
  });

  await test.step('Cancel a username edit, restore focus, and reopen with the saved value', async (step) => {
    await page.goto('/console/account');
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.locator('input[name^="username/"]').fill('discarded-carol');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.locator('input[name^="username/"]')).toBeHidden();
    await expect(page.getByRole('button', { name: '编辑', exact: true })).toBeFocused();
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await expect(page.locator('input[name^="username/"]')).toHaveValue('carol');
    await attachScreenshot(step, page, 'reopened-dialog');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByText('carol', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('carol', { exact: true })).toBeVisible();
    await attachScreenshot(step, page, 'after-cancel');
  });

  await test.step('Dismiss username editing with Escape and an outside click, restoring focus each time', async (step) => {
    const trigger = page.getByRole('button', { name: '编辑', exact: true });
    const username = page.locator('input[name^="username/"]');
    await trigger.click();
    await expect(username).toBeVisible();
    await attachScreenshot(step, page, 'dialog-open');
    await page.keyboard.press('Escape');
    await expect(username).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(username).toBeVisible();
    await page.getByRole('dialog', { name: '修改用户名' }).click({ position: { x: -10, y: -10 } });
    await expect(username).toBeHidden();
    await expect(trigger).toBeFocused();
    await attachScreenshot(step, page, 'after-dismiss');
  });

  await test.step('Submit an available username and persist the new profile address', async (step) => {
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.locator('input[name^="username/"]').fill('carol-updated');
    await page.getByRole('button', { name: '提交', exact: true }).click();
    await expect(page).toHaveURL('/u/@carol-updated');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Carol Updated', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Carol Updated', exact: true })).toHaveAttribute(
      'href',
      '/u/@carol-updated',
    );
    await page.goto('/console/account');
    await expect(page.getByText('carol-updated', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Carol Updated', exact: true })).toHaveAttribute(
      'href',
      '/u/@carol-updated',
    );
    await attachScreenshot(step, page);
  });
});

test('User corrects invalid profile and account input', async ({ actor, db }) => {
  const page = await actor('carol');

  await test.step('Reject an empty display name, then save and persist a valid name', async (step) => {
    await page.goto('/console/profile');
    const name = page.locator('input[name^="name/"]');
    await name.fill('');
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect.poll(() => name.evaluate((input) => (input as HTMLInputElement).validity.valueMissing)).toBe(true);
    expect((await db.query('SELECT name FROM "user" WHERE username = $1', ['carol'])).rows[0].name).toBe('Carol');
    await attachScreenshot(step, page, 'empty-name-rejected');
    await page.reload();
    await expect(name).toHaveValue('Carol');
    await name.fill('Carol Valid');
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Carol Valid', exact: true })).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('Carol Valid');
    await attachScreenshot(step, page, 'saved-name');
  });

  await test.step('Reject a username beginning with @ while keeping input, then save a valid username', async (step) => {
    await page.goto('/console/account');
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.locator('input[name^="username/"]').fill('@invalid-carol');
    await page.getByRole('button', { name: '提交', exact: true }).click();
    await expect(page.getByText('用户名不能以 @ 开头', { exact: false })).toBeVisible();
    await expect(page.locator('input[name^="username/"]')).toBeVisible();
    await expect(page.locator('input[name^="username/"]')).toHaveValue('@invalid-carol');
    expect((await db.query('SELECT username FROM "user" WHERE id = $1', ['user_reader_1'])).rows[0].username).toBe(
      'carol',
    );
    await attachScreenshot(step, page, 'invalid-username');
    await page.locator('input[name^="username/"]').fill('carol-valid');
    await page.getByRole('button', { name: '提交', exact: true }).click();
    await expect(page).toHaveURL('/u/@carol-valid');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Carol Valid', exact: true })).toBeVisible();
    await page.goto('/console/account');
    await expect(page.getByText('carol-valid', { exact: true })).toBeVisible();
    await attachScreenshot(step, page, 'saved-username');
  });
});

test('Author manages invitations and invites a new author', async ({ actor, db }) => {
  const author = await actor('alice');
  const reader = await actor('carol');
  let code: string;

  await test.step('Create and delete an invitation and restore the remaining quota', async (step) => {
    await author.goto('/console/invites');
    await expect(author.getByRole('button', { name: '创建邀请码(11)', exact: true })).toBeVisible();
    await author.getByRole('button', { name: '创建邀请码(11)', exact: true }).click();
    await expect(author.getByRole('button', { name: '创建邀请码(10)', exact: true })).toBeVisible();
    // The delete controls have no text; scope the button through its submitted invitation code.
    const created = (
      await db.query('SELECT code FROM invite_code WHERE inviter_id = $1 AND code != $2 AND used_at IS NULL', [
        'user_author_1',
        'INVITE_AUTHOR1_UNUSED',
      ])
    ).rows;
    expect(created).toHaveLength(1);
    code = created[0].code;
    await expect(author.getByText(code, { exact: true })).toBeVisible();
    await author
      .locator('form')
      .filter({ has: author.locator(`input[type="hidden"][value="${code}"]`) })
      .getByRole('button')
      .click();
    await expect(author.getByText(code, { exact: true })).toHaveCount(0);
    await expect(author.getByRole('button', { name: '创建邀请码(11)', exact: true })).toBeVisible();
    await author.reload();
    await expect(author.getByText(code, { exact: true })).toHaveCount(0);
    await expect(author.getByRole('button', { name: '创建邀请码(11)', exact: true })).toBeVisible();
    await attachScreenshot(step, author);
  });

  await test.step('Create an invitation, redeem it as a reader to grant author access, and persist both views', async (step) => {
    await author.getByRole('button', { name: '创建邀请码(11)', exact: true }).click();
    await expect(author.getByRole('button', { name: '创建邀请码(10)', exact: true })).toBeVisible();
    code = (
      await db.query('SELECT code FROM invite_code WHERE inviter_id = $1 AND code != $2 AND used_at IS NULL', [
        'user_author_1',
        'INVITE_AUTHOR1_UNUSED',
      ])
    ).rows[0].code;
    await expect(author.getByText(code, { exact: true })).toBeVisible();
    await reader.goto('/console/be-writer');
    await reader.locator('input[name^="inviteCode/"]').fill(code);
    await reader.getByRole('button', { name: '成为作者', exact: true }).click();
    await expect(reader).toHaveURL('/console/invites?welcome=true');
    await expect(reader.getByText('恭喜！邀请码验证通过！', { exact: false })).toBeVisible();
    await expect(reader.getByRole('link', { name: 'Alice', exact: true })).toHaveAttribute('href', '/u/@alice');
    await attachScreenshot(step, reader, 'new-author');
    await reader.getByRole('link', { name: '发表新文章', exact: true }).click();
    await expect(reader.getByRole('link', { name: '创建 Markdown 文章', exact: true })).toBeVisible();
    await reader.reload();
    await expect(reader.getByRole('link', { name: '创建 Markdown 文章', exact: true })).toBeVisible();
    await reader.goto('/console/invites');
    await reader.reload();
    await expect(reader.getByRole('link', { name: 'Alice', exact: true })).toBeVisible();
    await author.reload();
    await expect(author.getByRole('link', { name: 'Carol', exact: true })).toHaveAttribute('href', '/u/@carol');
    await expect(author.getByText(code, { exact: true })).toHaveCount(0);
    await expect(author.getByRole('button', { name: '创建邀请码(10)', exact: true })).toBeVisible();
    await attachScreenshot(step, author, 'inviter');
  });
});

test('Reader corrects an invalid invitation before becoming an author', async ({ actor }) => {
  const page = await actor('carol');

  await test.step('Reject nonexistent and already-used invitation codes without granting author access', async (step) => {
    await page.goto('/console/be-writer');
    for (const [code, error] of [
      ['NONEXISTENT_INVITATION', '邀请码不存在'],
      ['INVITE_AUTHOR1_USED', '邀请码已被使用'],
    ]) {
      await page.locator('input[name^="inviteCode/"]').fill(code);
      await page.getByRole('button', { name: '成为作者', exact: true }).click();
      await expect(page.getByText(error, { exact: false })).toBeVisible();
      await expect(page.getByRole('link', { name: '邀请', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: '发表新文章', exact: true })).toHaveCount(0);
      await attachScreenshot(step, page, code.toLowerCase());
      await page.reload();
      await expect(page.getByRole('button', { name: '成为作者', exact: true })).toBeVisible();
    }
  });

  await test.step('Redeem a valid invitation code and unlock author creation', async (step) => {
    await page.locator('input[name^="inviteCode/"]').fill('INVITE_AUTHOR1_UNUSED');
    await page.getByRole('button', { name: '成为作者', exact: true }).click();
    await expect(page).toHaveURL('/console/invites?welcome=true');
    await expect(page.getByRole('link', { name: '发表新文章', exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('link', { name: '发表新文章', exact: true }).click();
    await expect(page.getByRole('link', { name: '创建 Markdown 文章', exact: true })).toBeVisible();
    await attachScreenshot(step, page);
  });
});

test('Identity conflicts stay on their fields and preserve unsaved input', async ({ actor, db }) => {
  const page = await actor('carol');
  const alice = (await db.query('SELECT name FROM "user" WHERE username = $1', ['alice'])).rows[0];

  await test.step('Reject a taken display name on its field while preserving the biography, then save a unique name', async (step) => {
    await page.goto('/console/profile');
    await page.locator('input[name^="name/"]').fill(alice.name);
    await page.locator('textarea[name^="aboutMe/"]').fill('Keep this unsaved biography.');
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.locator('input[name^="name/"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('昵称已存在', { exact: true })).toBeVisible();
    await expect(page.locator('textarea[name^="aboutMe/"]')).toHaveValue('Keep this unsaved biography.');
    expect((await db.query('SELECT name FROM "user" WHERE username = $1', ['carol'])).rows[0].name).toBe('Carol');
    await attachScreenshot(step, page, 'conflict-error');
    await page.locator('input[name^="name/"]').fill('Carol Conflict Resolved');
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Carol Conflict Resolved', exact: true })).toBeVisible();
    await attachScreenshot(step, page, 'conflict-resolved');
  });

  await test.step('Reject a taken username on its field while preserving the entered value', async (step) => {
    await page.goto('/console/account');
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.locator('input[name^="username/"]').fill('alice');
    await page.getByRole('button', { name: '提交', exact: true }).click();
    await expect(page.locator('input[name^="username/"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('用户名已存在', { exact: true })).toBeVisible();
    await expect(page.locator('input[name^="username/"]')).toHaveValue('alice');
    await attachScreenshot(step, page);
  });
});

test('Profile field errors preserve values without JavaScript', async ({
  browser,
  app,
  sessions,
  extraHTTPHeaders,
}) => {
  const context = await browser.newContext({ baseURL: app, javaScriptEnabled: false, extraHTTPHeaders });
  try {
    await context.addCookies([{ name: 'auth_session', value: sessions.get('carol')!, url: app }]);
    const page = await context.newPage();

    await test.step('Submit a taken display name without JavaScript and preserve the entered name and biography', async (step) => {
      await page.goto('/console/profile');
      await page.locator('input[name^="name/"]').fill('Alice');
      await page.locator('textarea[name^="aboutMe/"]').fill('Retain this biography without JavaScript.');
      await page.getByRole('button', { name: '更新', exact: true }).click();
      await expect(page.getByText('昵称已存在', { exact: true })).toBeVisible();
      await expect(page.locator('input[name^="name/"]')).toHaveValue('Alice');
      await expect(page.locator('textarea[name^="aboutMe/"]')).toHaveValue('Retain this biography without JavaScript.');
      await attachScreenshot(step, page);
    });
  } finally {
    await context.close();
  }
});

test('User opens the console from their profile page', async ({ actor }) => {
  const page = await actor('carol');

  await test.step('Follow the console link from the profile and open profile settings', async (step) => {
    await page.goto('/u/@carol');
    await page.getByRole('link', { name: '控制台' }).click();
    await expect(page).toHaveURL('/console/profile');
    await expect(page.locator('input[name^="name/"]')).toBeVisible();
    await attachScreenshot(step, page);
  });
});

test('Visitor opening the console is sent to sign in, returning to it next', async ({ page }) => {
  await test.step('Visit console bookmarks as a visitor and redirect to authentication with return destination', async (step) => {
    await page.goto('/console/bookmarks');
    await expect(page).toHaveURL('/auth?next=%2Fconsole%2Fbookmarks');
    await attachScreenshot(step, page);
  });
});

test.describe('sign-in methods', () => {
  test.use({
    scenario: {
      prepare: async (db) => {
        await db.query(
          `INSERT INTO user_identity (provider, subject, user_id, display_name)
           VALUES ('github', 'gh-dave', $1, 'dave-login'), ('google', 'g-dave', $1, NULL)`,
          ['user_reader_2'],
        );
      },
    },
  });

  test('User reviews, links, and unlinks sign-in methods', async ({ actor, db }) => {
    const page = await actor('dave');

    await test.step('Open account settings and list linked and unlinked sign-in methods', async (step) => {
      await page.goto('/console/account');
      await expect(page.getByText('绑定用户名：dave-login', { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(page.getByText('绑定用户名：id:g-dave', { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(page.getByText('未绑定', { exact: true })).toHaveCount(1);
      await expect(page.getByRole('button', { name: '解绑', exact: true })).toHaveCount(2);
      await attachScreenshot(step, page);
    });

    await test.step('Start linking Telegram and ask to verify identity with a linked method first', async (step) => {
      await page.getByRole('link', { name: '绑定', exact: true }).click();
      await expect(page).toHaveURL('/auth?providers=google,github&link=telegram');
      await expect(page.getByText('验证身份', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /使用 .* 继续/ })).toHaveText([
        '使用 Google 继续',
        '使用 GitHub 继续',
      ]);
      await attachScreenshot(step, page);
    });

    await test.step('Unlink Google after confirming the last-method warning and persist the updated list', async (step) => {
      await page.goto('/console/account?linked=github');
      await expect(page.getByRole('status')).toHaveText('已绑定 GitHub。');
      await page.getByRole('button', { name: '解绑', exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: '解绑 Google' });
      await expect(dialog.getByText('绑定用户名：id:g-dave', { exact: true })).toBeVisible();
      await expect(dialog).toContainText('解绑 Google 后，你将只能用 GitHub 登录，请确认你仍能登录此账户。');
      await expect(dialog).not.toContainText('dave-login');
      await attachScreenshot(step, page, 'unlink-warning');
      await dialog.getByRole('button', { name: '解绑', exact: true }).click();
      await expect(page).toHaveURL('/console/account?unlinked=google');
      await expect(page.getByRole('status')).toHaveText('已解绑 Google。');
      await expect(page.getByText('绑定用户名：id:g-dave', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '解绑', exact: true })).toHaveCount(0);
      expect((await db.query('SELECT provider FROM user_identity WHERE user_id = $1', ['user_reader_2'])).rows).toEqual(
        [{ provider: 'github' }],
      );
      await page.reload();
      await expect(page.getByText('未绑定', { exact: true })).toHaveCount(2);
      await expect(page.getByText('绑定用户名：dave-login', { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '绑定', exact: true })).toHaveCount(2);
      await attachScreenshot(step, page, 'after-unlink');
    });

    await test.step('Start linking Telegram with one method left and explain re-authentication before cancelling', async (step) => {
      await page.getByRole('button', { name: '绑定', exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: '绑定 Telegram' });
      await expect(dialog).toContainText(
        '需要先用你的 GitHub（dave-login）账户验证身份，验证通过后会继续跳转到 Telegram 完成绑定',
      );
      await attachScreenshot(step, page);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL('/console/account?unlinked=google');
    });

    await test.step('Confirm unlinking from a stale dialog and report changed authorization without modifying methods', async (step) => {
      await db.query(`INSERT INTO user_identity (provider, subject, user_id) VALUES ('google', 'g-dave-2', $1)`, [
        'user_reader_2',
      ]);
      await page.reload();
      await page.getByRole('button', { name: '解绑', exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: '解绑 Google' });
      await db.query(`DELETE FROM user_identity WHERE subject = 'g-dave-2'`);
      await dialog.getByRole('button', { name: '解绑', exact: true }).click();
      await expect(page).toHaveURL('/console/account?error=changed');
      await expect(page.getByRole('alert')).toHaveText('授权信息已变更，请重试');
      await expect(dialog).toBeHidden();
      await expect(page.getByText('未绑定', { exact: true })).toHaveCount(2);
      await expect(page.getByText('绑定用户名：dave-login', { exact: true }).filter({ visible: true })).toBeVisible();
      await attachScreenshot(step, page);
    });

    await test.step('Return from a failed link and explain the failure', async (step) => {
      await page.goto('/console/account?error=identity_taken');
      await expect(page.getByRole('alert')).toHaveText('该账户已被其他用户绑定');
      await attachScreenshot(step, page);
    });
  });
});

test.describe('sign-in methods with long names', () => {
  test.use({
    scenario: {
      prepare: async (db) => {
        await db.query(
          `INSERT INTO user_identity (provider, subject, user_id, display_name)
           VALUES ('github', 'gh-dave', $1, $2), ('telegram', 'tg-dave', $1, $3)`,
          ['user_reader_2', 'a'.repeat(39), 'b'.repeat(32)],
        );
      },
    },
  });

  test('Long sign-in method names wrap on a narrow screen', async ({ actor }) => {
    const page = await actor('dave');
    const unlinkButtons = page.getByRole('button', { name: '解绑', exact: true });

    await test.step('Open account settings at phone width without horizontal overflow and keep unlink buttons in view', async (step) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/console/account');
      await expect(unlinkButtons).toHaveCount(2);
      const viewport = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.width);
      for (const button of await unlinkButtons.all()) {
        const box = (await button.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      }
      await attachScreenshot(step, page);
    });

    await test.step('Open the unlink dialog at phone width and fit the long username without overflow', async (step) => {
      await unlinkButtons.first().click();
      const dialog = page.getByRole('dialog', { name: '解绑 Telegram' });
      await expect(dialog.getByText(`绑定用户名：${'b'.repeat(32)}`, { exact: true })).toBeVisible();
      const size = await dialog.evaluate((element) => ({
        width: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));
      expect(size.scrollWidth).toBeLessThanOrEqual(size.width);
      await attachScreenshot(step, page);
    });
  });
});
