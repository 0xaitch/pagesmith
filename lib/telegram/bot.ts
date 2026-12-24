/**
 * The few Telegram Bot API calls Pagesmith needs, over plain fetch.
 * https://core.telegram.org/bots/api
 */

type InlineButton = { text: string; web_app?: { url: string }; callback_data?: string; url?: string };
export type Keyboard = { inline_keyboard: InlineButton[][] };

function token(): string {
  const t = process.env.TELEGRAM_BOT_TOKEN;
  if (!t) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  return t;
}

export class BotError extends Error {
  constructor(public readonly method: string, detail: string) {
    super(`Telegram ${method} failed: ${detail}`);
    this.name = "BotError";
  }
}

async function call<T = unknown>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: "POST",
    headers: isForm ? undefined : { "content-type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  // The token is part of the URL, so errors only ever report Telegram's description.
  if (!json.ok) throw new BotError(method, json.description ?? `HTTP ${res.status}`);
  return json.result as T;
}

export function sendMessage(chatId: number, text: string, keyboard?: Keyboard) {
  return call("sendMessage", { chat_id: chatId, text, reply_markup: keyboard, link_preview_options: { is_disabled: true } });
}

export function sendDocument(chatId: number, file: Buffer, filename: string, caption: string, keyboard?: Keyboard) {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption.slice(0, 1024));
  if (keyboard) form.set("reply_markup", JSON.stringify(keyboard));
  form.set("document", new Blob([new Uint8Array(file)], { type: "application/pdf" }), filename);
  return call("sendDocument", form);
}

export function answerCallbackQuery(id: string, text?: string) {
  return call("answerCallbackQuery", { callback_query_id: id, text });
}

export function setWebhook(url: string, secretToken: string) {
  return call("setWebhook", { url, secret_token: secretToken, allowed_updates: ["message", "callback_query"] });
}

export function setMyDescription(description: string) {
  return call("setMyDescription", { description });
}

export function setMyShortDescription(short_description: string) {
  return call("setMyShortDescription", { short_description });
}

export function setMyCommands(commands: { command: string; description: string }[]) {
  return call("setMyCommands", { commands });
}

/** Sets the bot's own profile picture. Telegram takes a static JPG, uploaded as a new file. */
export function setMyProfilePhoto(jpg: Buffer) {
  const form = new FormData();
  form.set("photo", JSON.stringify({ type: "static", photo: "attach://avatar" }));
  form.set("avatar", new Blob([new Uint8Array(jpg)], { type: "image/jpeg" }), "avatar.jpg");
  return call("setMyProfilePhoto", form);
}

export function setChatMenuButton(appUrl: string) {
  return call("setChatMenuButton", { menu_button: { type: "web_app", text: "Pagesmith", web_app: { url: appUrl } } });
}

/** The button that opens the mini app. */
export function openAppKeyboard(appUrl: string, text = "Open Pagesmith"): Keyboard {
  return { inline_keyboard: [[{ text, web_app: { url: appUrl } }]] };
}
