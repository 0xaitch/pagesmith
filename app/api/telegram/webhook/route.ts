import { requeueRun, upsertUser } from "@/lib/db";
import { appUrl, triggerStep } from "@/lib/runs";
import { isAllowed } from "@/lib/telegram/auth";
import { answerCallbackQuery, openAppKeyboard, sendMessage } from "@/lib/telegram/bot";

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
      if (!isAllowed(m.from.id)) {
        await sendMessage(m.chat.id, `Pagesmith is invite-only for now. To ask for access, send its owner your Telegram id: ${m.from.id}`);
      } else {
        await upsertUser(m.from);
        const hello = m.text?.startsWith("/start")
          ? `Hi ${m.from.first_name}. Pagesmith writes a one-pager for one specific buyer, checks it against a 100-point rubric, and sends you the PDF here.\n\nOpen it, add your offer and content library once, then describe the buyer.`
          : "Open Pagesmith to make a one-pager:";
        await sendMessage(m.chat.id, hello, openAppKeyboard(appUrl()));
      }
    }

    const cb = update.callback_query;
    if (cb) {
      const runId = cb.data?.startsWith("retry:") ? cb.data.slice(6) : null;
      if (!runId || !isAllowed(cb.from.id)) {
        await answerCallbackQuery(cb.id);
      } else if (await requeueRun(runId, cb.from.id)) {
        await triggerStep(runId);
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
