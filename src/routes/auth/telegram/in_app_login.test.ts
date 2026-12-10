import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectInAppLogin } from './in_app_login';

type Receive = (eventType: string, eventData: unknown) => unknown;
type LoginCallback = (result: { id_token?: string; error?: string }) => void;

// A window inside a Telegram client, with a fake `telegram-login.js` that behaves as the real one: on load it installs
// `receiveEvent` on `Telegram.WebView` and `Telegram.TelegramGameProxy` and sends its own `oauth_request` probe. The
// client delivers events to the `receiver` one, and answers every `oauth_request` with `oauth_supported`
// synchronously, before the page could hook the events, unless `supported` is false.
function telegramWindow({
  supported = true,
  loads = true as boolean | 'hangs' | 'empty',
  receiver = 'WebView' as 'WebView' | 'TelegramGameProxy',
} = {}) {
  const scripts: { src?: string; onload?: () => void; onerror?: () => void }[] = [];
  const libraryEvents: string[] = [];
  const auth = vi.fn<(options: object, callback: LoginCallback) => void>();
  const postEvent = vi.fn((eventType: string, eventData: string) => {
    void eventData;
    if (eventType === 'oauth_request' && supported) receive()('oauth_supported', { version: 1 });
  });
  const win = {
    TelegramWebviewProxy: { postEvent },
    Telegram: undefined as
      | undefined
      | {
          WebView: { receiveEvent: Receive };
          TelegramGameProxy: { receiveEvent: Receive };
          Login: { auth: typeof auth };
        },
    document: {
      createElement: () => {
        const script = {};
        scripts.push(script);
        return script;
      },
      head: {
        append: (script: (typeof scripts)[number]) =>
          queueMicrotask(() => {
            if (loads === 'hangs') return;
            if (!loads) return script.onerror?.();
            if (loads === 'empty') return script.onload?.();
            const receiveEvent: Receive = (eventType) => void libraryEvents.push(eventType);
            win.Telegram = { WebView: { receiveEvent }, TelegramGameProxy: { receiveEvent }, Login: { auth } };
            postEvent('oauth_request', '{}');
            script.onload?.();
          }),
      },
    },
  };
  // What the client calls to deliver an event: whatever its receiver's `receiveEvent` is at that moment.
  const receive = () => win.Telegram![receiver].receiveEvent;
  // The callback the page passed to the latest `Telegram.Login.auth` call.
  const lastCallback = () => auth.mock.lastCall![1];
  return { win: win as unknown as Window, scripts, postEvent, auth, receive, lastCallback, libraryEvents };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('connectInAppLogin', () => {
  it('resolves to null outside the in-app browser without loading anything', async () => {
    const append = vi.fn();
    const win = { document: { createElement: () => ({}), head: { append } } } as unknown as Window;

    expect(await connectInAppLogin(win)).toBeNull();
    expect(append).not.toHaveBeenCalled();
  });

  it("loads Telegram's login library and is ready though the client answered the library's probe before the page listened", async () => {
    const telegram = telegramWindow();

    expect(await connectInAppLogin(telegram.win)).toBeTypeOf('function');
    expect(telegram.scripts.map((script) => script.src)).toEqual(['https://oauth.telegram.org/js/telegram-login.js']);
    expect(telegram.postEvent.mock.calls.filter(([eventType]) => eventType === 'oauth_request')).toEqual([
      ['oauth_request', '{}'],
      ['oauth_request', '{}'],
    ]);
  });

  it('resolves to null when the client does not answer within one second', async () => {
    vi.useFakeTimers();
    const telegram = telegramWindow({ supported: false });

    const connecting = connectInAppLogin(telegram.win);
    await vi.advanceTimersByTimeAsync(999);
    telegram.receive()('oauth_unrelated', {});
    await vi.advanceTimersByTimeAsync(1);

    expect(await connecting).toBeNull();
  });

  it('resolves to null when the library fails to load', async () => {
    expect(await connectInAppLogin(telegramWindow({ loads: false }).win)).toBeNull();
  });

  it('resolves to null when the library does not load within ten seconds', async () => {
    vi.useFakeTimers();
    const connecting = connectInAppLogin(telegramWindow({ loads: 'hangs' }).win);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await connecting).toBeNull();
  });

  it('resolves to null when the library loads without its login API', async () => {
    expect(await connectInAppLogin(telegramWindow({ loads: 'empty' }).win)).toBeNull();
  });

  it("keeps delivering every event to the library's own handler", async () => {
    const telegram = telegramWindow();
    await connectInAppLogin(telegram.win);

    telegram.receive()('oauth_result_failed', null);

    expect(telegram.libraryEvents).toEqual(['oauth_supported', 'oauth_supported', 'oauth_result_failed']);
  });

  it('asks the client to confirm with the client ID and nonce and resolves to the ID token Telegram returns', async () => {
    const telegram = telegramWindow();
    const login = (await connectInAppLogin(telegram.win))!;

    const attempt = login({ clientId: '123456789', nonce: 'nonce' });
    expect(telegram.auth).toHaveBeenCalledWith({ client_id: '123456789', nonce: 'nonce' }, expect.any(Function));
    telegram.lastCallback()({ id_token: 'id-token' });

    expect(await attempt).toEqual({ status: 'confirmed', idToken: 'id-token' });
  });

  it.each([
    [
      'the client reports a failure',
      (telegram: ReturnType<typeof telegramWindow>) => telegram.receive()('oauth_result_failed', null),
    ],
    [
      'Telegram returns an error',
      (telegram: ReturnType<typeof telegramWindow>) => telegram.lastCallback()({ error: 'denied' }),
    ],
  ])('resolves a login attempt to failed when %s', async (_name, fail) => {
    const telegram = telegramWindow();
    const login = (await connectInAppLogin(telegram.win))!;

    const attempt = login({ clientId: '123456789', nonce: 'nonce' });
    fail(telegram);

    expect(await attempt).toEqual({ status: 'failed' });
  });

  it('sees the events of a client that delivers them to Telegram.TelegramGameProxy, as the iOS in-app browser does', async () => {
    const telegram = telegramWindow({ receiver: 'TelegramGameProxy' });
    const login = (await connectInAppLogin(telegram.win))!;

    const attempt = login({ clientId: '123456789', nonce: 'nonce' });
    telegram.receive()('oauth_result_failed', null);

    expect(await attempt).toEqual({ status: 'failed' });
    expect(telegram.libraryEvents).toEqual(['oauth_supported', 'oauth_supported', 'oauth_result_failed']);
  });

  it('settles only the latest of several login attempts', async () => {
    const telegram = telegramWindow();
    const login = (await connectInAppLogin(telegram.win))!;
    const settled: string[] = [];

    void login({ clientId: '123456789', nonce: 'nonce' }).then(() => settled.push('first'));
    const firstCallback = telegram.lastCallback();
    const second = login({ clientId: '123456789', nonce: 'nonce' });
    firstCallback({ id_token: 'stale' });
    telegram.receive()('oauth_result_failed', null);

    expect(await second).toEqual({ status: 'failed' });
    expect(settled).toEqual([]);
  });
});
