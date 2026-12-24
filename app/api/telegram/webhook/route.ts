import { requeueRun, upsertUser } from "@/lib/db";
import { appUrl, startWork } from "@/lib/runs";
import { isAllowed } from "@/lib/telegram/auth";
import { answerCallbackQuery, openAppKeyboard, sendMessage } from "@/lib/telegram/bot";
import { help, loginPrompt, notInvited, openPrompt, welcome } from "@/lib/telegram/copy";
import { LINK_MINUTES, makeLoginLink } from "@/lib/web-session";

interface From { id: number; first_name: string; username?: string }
interface Update {
  message?: { chat: { id: number; type: string }; from?: From; text?: string };
  callback_query?: { id: string; from: From; data?: string };
}

/** Messages and button taps sent to the bot. Telegram signs each call with the webhook secret. */
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return Response.json({ error: "Not allowed" }, { status: 403 });
  }
  const update = (await req.json().catch(() => ({}))) as Update;

  try {
    const m = update.message;
    if (m?.from && m.chat.type === "private") {
      const text = m.text?.trim() ?? "";
      if (!isAllowed(m.from.id)) {
        await sendMessage(m.chat.id, text.startsWith("/help") ? help() : notInvited(m.from.first_name, m.from.id));
      } else {
        await upsertUser(m.from);
        if (text === "/login" || text === "/start login") {
          const link = `${appUrl()}/api/auth/link?t=${makeLoginLink(m.from)}`;
          await sendMessage(m.chat.id, loginPrompt(LINK_MINUTES), { inline_keyboard: [[{ text: "Log in to the website", url: link }]] });
        } else if (text.startsWith("/help")) await sendMessage(m.chat.id, help(), openAppKeyboard(appUrl()));
        else if (text.startsWith("/start")) await sendMessage(m.chat.id, welcome(m.from.first_name), openAppKeyboard(appUrl()));
        else await sendMessage(m.chat.id, openPrompt(), openAppKeyboard(appUrl()));
      }
    }

    const cb = update.callback_query;
    if (cb) {
      const runId = cb.data?.startsWith("retry:") ? cb.data.slice(6) : null;
      if (!runId || !isAllowed(cb.from.id)) {
        await answerCallbackQuery(cb.id);
      } else if (await requeueRun(runId, cb.from.id)) {
        await startWork(runId);
        await answerCallbackQuery(cb.id, "Carrying on from where it stopped");
      } else {
        await answerCallbackQuery(cb.id, "That one is already running or finished");
      }
    }
  } catch (e) {
    console.error("webhook:", (e as Error).message);
  }
  // Always 200, or Telegram keeps resending the same update.
  return Response.json({ ok: true });
}
