// in_app_login.ts drives Telegram's in-app login through Telegram's own `telegram-login.js`, which exchanges web
// events with the Telegram client and hands the page an ID token. The library keeps whether the client supports
// in-app login to itself, so this module hooks the events the client delivers to learn the same.

const libraryUrl = 'https://oauth.telegram.org/js/telegram-login.js';
const loadTimeout = 10_000;
const supportTimeout = 1000;

/** The outcome of one in-app login attempt. The ID token is unverified: only the server may trust it. */
export type InAppLoginResult = { status: 'confirmed'; idToken: string } | { status: 'failed' };

/** Asks the Telegram client to confirm signing in to `clientId`, whose ID token will carry `nonce`. */
export type InAppLogin = (params: { clientId: string; nonce: string }) => Promise<InAppLoginResult>;

// The parts of the web event bridge and of `telegram-login.js` this module uses. The client delivers each event by
// calling `receiveEvent` on one of two receivers the library installs when it loads: Telegram documents
// `Telegram.WebView`, and the iOS in-app browser calls `Telegram.TelegramGameProxy`.
type EventReceiver = { receiveEvent(eventType: string, eventData: unknown): unknown };
type TelegramWindow = Window & {
  TelegramWebviewProxy?: { postEvent(eventType: string, eventData: string): void };
  Telegram?: {
    WebView?: EventReceiver;
    TelegramGameProxy?: EventReceiver;
    Login?: {
      auth(
        options: { client_id: string; nonce: string },
        callback: (result: { id_token?: string; error?: string }) => void,
      ): void;
    };
  };
};

/**
 * Prepares Telegram's in-app login on this page. Resolves to null at once, loading nothing, outside Telegram's in-app
 * browser, which is when `win.TelegramWebviewProxy` is absent. Otherwise loads `https://oauth.telegram.org/js/
 * telegram-login.js` and asks the client whether it supports in-app login. Resolves to null when the script fails to
 * load within ten seconds, loads without installing an event receiver and `Telegram.Login`, or the client does not
 * answer within one second, as older clients do not; and to an `InAppLogin` otherwise.
 *
 * Each `InAppLogin` call is one attempt. It resolves to `confirmed` with the ID token, or to `failed` when the user
 * declines, the client reports a failure, or Telegram returns an error instead of a token. Calling it again starts a
 * new attempt, and an earlier attempt still pending then never settles.
 */
export async function connectInAppLogin(win: Window = window): Promise<InAppLogin | null> {
  const telegram = win as TelegramWindow;
  const proxy = telegram.TelegramWebviewProxy;
  if (!proxy) return null;
  try {
    await loadLibrary(win.document);
  } catch {
    return null;
  }
  const library = telegram.Telegram?.Login;
  const receivers = [telegram.Telegram?.WebView, telegram.Telegram?.TelegramGameProxy].filter((r) => r !== undefined);
  if (!library || receivers.length === 0) return null;

  // Hook every receiver, since clients differ in which one they call. The library's handler runs first, so it has
  // seen `oauth_supported` whenever a listener here sees it.
  const listeners = new Set<(eventType: string) => void>();
  for (const receiver of receivers) {
    const libraryReceive = receiver.receiveEvent;
    receiver.receiveEvent = (eventType, eventData) => {
      const result = libraryReceive(eventType, eventData);
      for (const listener of listeners) listener(eventType);
      return result;
    };
  }

  // The client may have answered the library's own probe before the hook above existed, so ask again.
  const supported = await new Promise<boolean>((resolve) => {
    const listener = (eventType: string) => {
      if (eventType === 'oauth_supported') done(true);
    };
    const timer = setTimeout(() => done(false), supportTimeout);
    function done(value: boolean) {
      clearTimeout(timer);
      listeners.delete(listener);
      resolve(value);
    }
    listeners.add(listener);
    proxy.postEvent('oauth_request', '{}');
  });
  if (!supported) return null;

  // The library ignores `oauth_result_failed`, so a failed attempt is seen only here. Only the latest attempt settles.
  let settle: ((result: InAppLoginResult) => void) | undefined;
  listeners.add((eventType) => {
    if (eventType === 'oauth_result_failed') settle?.({ status: 'failed' });
  });
  return ({ clientId, nonce }) =>
    new Promise((resolve) => {
      const current = (result: InAppLoginResult) => {
        if (settle !== current) return;
        settle = undefined;
        resolve(result);
      };
      settle = current;
      library.auth({ client_id: clientId, nonce }, (result) =>
        current(result.id_token ? { status: 'confirmed', idToken: result.id_token } : { status: 'failed' }),
      );
    });
}

function loadLibrary(document: Document): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = libraryUrl;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`failed to load ${libraryUrl}`));
    setTimeout(() => reject(new Error(`timed out loading ${libraryUrl}`)), loadTimeout);
    document.head.append(script);
  });
}
