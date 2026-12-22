/**
 * Sets the bot's public profile: description, short description, commands and, if you pass a JPG,
 * its profile picture. The texts live in lib/telegram/copy.ts.
 *   npm run bot:profile                 texts and commands
 *   npm run bot:profile -- avatar.jpg   and the picture too
 */
import { readFileSync } from "node:fs";
import { setMyCommands, setMyDescription, setMyProfilePhoto, setMyShortDescription } from "../lib/telegram/bot";
import { isOpen } from "../lib/telegram/auth";
import { COMMANDS, description, SHORT_DESCRIPTION } from "../lib/telegram/copy";

try { process.loadEnvFile(".env.local"); } catch { /* use the shell's environment */ }
if (!process.env.TELEGRAM_BOT_TOKEN) {
  console.error("TELEGRAM_BOT_TOKEN is not set. Put it in .env.local or your shell's environment.");
  process.exit(1);
}

// Matches the access setting: set OPEN_ACCESS=true in .env.local when Pagesmith is open to everyone.
await setMyDescription(description(isOpen()));
await setMyShortDescription(SHORT_DESCRIPTION);
await setMyCommands(COMMANDS);
console.log("Description, short description and commands set.");

const photo = process.argv[2];
if (photo) {
  await setMyProfilePhoto(readFileSync(photo));
  console.log("Profile picture set.");
}
