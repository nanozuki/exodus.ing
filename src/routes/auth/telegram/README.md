# src/routes/auth/telegram

The handoff page every Telegram round trip starts at. An ordinary browser goes
straight on to Telegram's authorization page; inside Telegram's in-app browser,
whose app link Telegram's authorization page cannot use, the page runs
Telegram's in-app login and posts the resulting ID token to the callback.
[Telegram Handoff](../../../../docs/auth.md#telegram-handoff) shows the flow.
