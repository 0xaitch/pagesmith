import { upsertUser, useLoginLink } from "@/lib/db";
import { isAllowed } from "@/lib/telegram/auth";
import { makeSessionCookie, readLoginLink } from "@/lib/web-session";

/** The bot's "Log in to the website" button opens this. It works once, for a few minutes. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (problem?: string) => new URL(problem ? `/?login=${problem}` : "/", url.origin);

  const link = readLoginLink(url.searchParams.get("t") ?? "");
  if (link === "expired") return Response.redirect(back("expired"), 303);
  if (!link || !isAllowed(link.user.id)) return Response.redirect(back("invalid"), 303);
  if (!(await useLoginLink(link.nonce))) return Response.redirect(back("used"), 303);

  await upsertUser(link.user);
  return new Response(null, { status: 303, headers: { location: back().toString(), "set-cookie": makeSessionCookie(link.user) } });
}
