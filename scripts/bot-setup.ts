/**
 * Points the Telegram bot at the deployed app: webhook for messages, and a menu button that
 * opens the mini app. Run once after deploying, and again if APP_URL changes.
 *   npm run bot:setup
 */
import { setChatMenuButton, setWebhook } from "../lib/telegram/bot";

try { process.loadEnvFile(".env.local"); } catch { /* use the shell's environment */ }

const missing = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "APP_URL"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")}. Put them in .env.local or your shell's environment.`);
  process.exit(1);
}
const app = process.env.APP_URL!.replace(/\/+$/, "");
if (!app.startsWith("https://")) {
  console.error("APP_URL must be the app's public https address; Telegram won't call anything else.");
  process.exit(1);
}

await setWebhook(`${app}/api/telegram/webhook`, process.env.TELEGRAM_WEBHOOK_SECRET!);
await setChatMenuButton(app);
console.log(`Bot set up: messages go to ${app}/api/telegram/webhook, and the menu button opens ${app}`);
