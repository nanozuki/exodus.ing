// in_app_login.ts drives Telegram's in-app login through Telegram's own `telegram-login.js`, which exchanges web
// events with the Telegram client and hands the page an ID token. The library keeps whether the client supports
// in-app login to itself, so this module hooks the events the client delivers to learn the same.

const libraryUrl = 'https://oauth.telegram.org/js/telegram-login.js';
const loadTimeout = 10_000;
const supportTimeout = 1000;

/** The ID token is unverified: only the server may trust it. */
export type InAppLoginResult = { status: 'confirmed'; idToken: string } | { status: 'failed' };

/** Asks the Telegram client to confirm signing in to `clientId`, whose ID token will carry `nonce`. */
export type InAppLogin = (params: { clientId: string; nonce: string }) => Promise<InAppLoginResult>;

// Telegram delivers events via `receiveEvent` on `Telegram.WebView` (documented)
// or `Telegram.TelegramGameProxy` (iOS in-app browser).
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
 * Prepares Telegram's in-app login and returns a login function, or `null` when
 * unavailable.
 *
 * - Returns `null` immediately without loading external scripts outside
 *   Telegram's in-app browser.
 * - Returns `null` if Telegram's script fails to load or the client does not
 *   report in-app login support in time.
 * - Calling the returned `InAppLogin` again starts a new attempt; any earlier
 *   pending attempt then never settles.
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
    const libraryReceive = receiver.receiveEvent.bind(receiver);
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
