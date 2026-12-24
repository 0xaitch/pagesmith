/** Everything the bot says, in one place. Keep it short and human. */

export const OWNER = "@thisisaitchkay";
/** The bot's username, for "Log in with Telegram" and t.me links. */
export const BOT_USERNAME = "thepagesmithbot";
export const WEBSITE = "pagesmithonepager.vercel.app";

/** Shown on the bot's profile, under its name (max 120 characters). */
export const SHORT_DESCRIPTION = "Sales one-pagers written for one buyer, checked claim by claim, and sent to you as a PDF.";

/** Shown in an empty chat before someone taps Start (max 512 characters). */
export const description = (open: boolean) => `Hey, I'm Pagesmith.

Tell me who you're selling to and what they care about. I'll write a one-pager just for them, back every claim with your own sources, score it against a 100-point rubric, and send you the PDF right here.

${open ? `Free to use, here or at ${WEBSITE}. Questions or feedback? Message ${OWNER}.` : `It's invite-only for now. Want in? Message ${OWNER}.`}`;

export const COMMANDS = [
  { command: "start", description: "Open Pagesmith" },
  { command: "login", description: "Log in on the website" },
  { command: "help", description: "How it works" },
];

export const welcome = (name: string) => `Hey ${name}, welcome to Pagesmith.

Add your offer and the facts you can back up once. Then tell me about the buyer, and I'll write a one-pager for that one reader, score it, and send the PDF here. Usually takes a few minutes.

Tap below to get started.`;

export const loginPrompt = (minutes: number) => `Here's your login for ${WEBSITE}. Tap the button to log in on the website. It works once, for the next ${minutes} minutes.`;

/** Deep link that opens the bot and asks it for a website login. */
export const LOGIN_LINK = `https://t.me/${BOT_USERNAME}?start=login`;

export const help = () => `How Pagesmith works:

1. Open the app and add your offer and content library. You only do this once.
2. Describe the buyer: who they are, what's hurting, what they'll push back on.
3. I write the page, check it, and send you the PDF here with its score.

Stuck, or have feedback? Message ${OWNER}.`;

export const notInvited = (name: string, id: number) => `Hey ${name}, thanks for stopping by. Pagesmith is invite-only for now.

If you'd like access, message ${OWNER} with your Telegram id: ${id}`;

export const openPrompt = () => "Tap below to open Pagesmith.";
