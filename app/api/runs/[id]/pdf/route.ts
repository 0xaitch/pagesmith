import { getRun } from "@/lib/db";
import { renderPdf } from "@/lib/onepager/render";
import { pdfFilename } from "@/lib/runs";
import { getSession } from "@/lib/session";

/** The finished one-pager as a PDF, drawn again from the saved draft. Only for its owner. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = getSession(req);
  if (!s.ok) return s.response;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  const run = await getRun(id);
  const result = run?.state?.result;
  if (!run || run.telegram_id !== s.user.id || !result) return Response.json({ error: "Not found" }, { status: 404 });

  const { pdf } = await renderPdf(result.draft, { title: `${run.offer.product} for ${run.intake.buyerCompany}`, author: run.offer.seller });
  return new Response(new Uint8Array(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${pdfFilename(run)}"`, "cache-control": "private, no-store" },
  });
}
