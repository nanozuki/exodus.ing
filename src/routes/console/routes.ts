import { userHasPermission, type LoggedInUser } from '#lib/models/user.js';
import { Permission } from '#lib/models/role.js';

export const consoleRoutes = {
  profile: { route: '/console/profile', title: '个人资料' },
  bookmarks: { route: '/console/bookmarks', title: '收藏' },
  account: { route: '/console/account', title: '账户' },
  invites: { route: '/console/invites', title: '邀请' },
  beWriter: { route: '/console/be-writer', title: '成为作者' },
} as const;

export type ConsoleRoute = (typeof consoleRoutes)[keyof typeof consoleRoutes];

export function getConsoleRoutes(user: LoggedInUser): ConsoleRoute[] {
  const routes: ConsoleRoute[] = [consoleRoutes.profile, consoleRoutes.bookmarks, consoleRoutes.account];
  const isWriter = userHasPermission(user, Permission.CreateArticle);
  if (!isWriter) {
    routes.push(consoleRoutes.beWriter);
  } else {
    routes.push(consoleRoutes.invites);
  }
  return routes;
}
