"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* ---------------- Telegram bridge ---------------- */

interface TelegramWebApp {
  initData: string;
  ready(): void;
  expand(): void;
  HapticFeedback?: { notificationOccurred(t: "success" | "error" | "warning"): void };
}
declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

/** Waits briefly for Telegram's script; resolves to null outside Telegram. */
function waitForTelegram(): Promise<TelegramWebApp | null> {
  return new Promise((resolve) => {
    let tries = 0;
    const check = () => {
      const tg = window.Telegram?.WebApp;
      if (tg || tries++ > 20) return resolve(tg ?? null);
      setTimeout(check, 100);
    };
    check();
  });
}

/* ---------------- types (mirror lib/onepager/types.ts) ---------------- */

type Kind = "metric" | "case_study" | "quote" | "logo" | "feature" | "objection_answer";
interface LibraryItem { id: string; kind: Kind; text: string; source: string; customer?: string; industry?: string; size?: string }
interface Offer { seller: string; product: string; summary: string; brandColor?: string }
interface RunSummary { id: string; status: "queued" | "running" | "done" | "failed"; buyer: string; step: string | null; total: number | null; error: string | null; stalled: boolean; created_at: string }

const KINDS: { value: Kind; label: string; prefix: string; hint: string }[] = [
  { value: "metric", label: "Metric", prefix: "m", hint: "Audit prep cut from 6 weeks to 5 days" },
  { value: "case_study", label: "Case study", prefix: "c", hint: "Contoso Pay passed SOC 2 Type II on the first attempt" },
  { value: "quote", label: "Customer quote", prefix: "q", hint: "We stopped dreading audit season" },
  { value: "feature", label: "Feature", prefix: "f", hint: "Connects to 120+ tools in a day" },
  { value: "objection_answer", label: "Objection answer", prefix: "o", hint: "Pays for itself in the first audit" },
  { value: "logo", label: "Customer logo", prefix: "l", hint: "Contoso Pay" },
];

const JOBS = [
  { value: "executive_brief", label: "Executive brief", hint: "for the person who signs" },
  { value: "champion_kit", label: "Champion kit", hint: "helps your contact sell it internally" },
  { value: "technical_fit", label: "Technical fit", hint: "for the people who'll run it" },
  { value: "comparison", label: "Comparison", hint: "against the alternatives they're weighing" },
  { value: "recap", label: "Meeting recap", hint: "what was agreed, what's next" },
];

const STEP_LABELS: Record<string, string> = {
  generate: "Writing the draft", revise: "Revising", skim: "Five-second skim test", judge: "Scoring against the rubric", done: "Sending the PDF",
};

const emptyIntake = {
  buyerCompany: "", buyerRole: "", industry: "", size: "", job: "executive_brief",
  pain: "", painQuote: "", objection: "", trigger: "", competitors: "", nextStep: "",
};
type IntakeForm = typeof emptyIntake;

/* ---------------- app ---------------- */

type Tab = "new" | "offer" | "runs";

export default function Home() {
  const [auth, setAuth] = useState<string | null | undefined>(undefined); // undefined = still loading
  const tgRef = useRef<TelegramWebApp | null>(null);
  const [name, setName] = useState("");
  const [fatal, setFatal] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("new");
  const [offer, setOffer] = useState<Offer>({ seller: "", product: "", summary: "", brandColor: "#1d4ed8" });
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [intake, setIntake] = useState<IntakeForm>(emptyIntake);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const api = useCallback(async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (auth) headers.set("authorization", `tma ${auth}`);
    if (init.body) headers.set("content-type", "application/json");
    const res = await fetch(path, { ...init, headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error ?? `Request failed (${res.status})`), { status: res.status });
    return json;
  }, [auth]);

  const haptic = (t: "success" | "error") => tgRef.current?.HapticFeedback?.notificationOccurred(t);
  const flash = (kind: "ok" | "error", text: string) => { setMsg({ kind, text }); haptic(kind === "ok" ? "success" : "error"); };

  // Log in with the data Telegram gave this page. Outside Telegram there is none; in local
  // development the server may still accept the request (DEV_TELEGRAM_ID).
  useEffect(() => {
    waitForTelegram().then((tg) => {
      tgRef.current = tg;
      tg?.ready();
      tg?.expand();
      setAuth(tg?.initData || null);
    });
  }, []);

  useEffect(() => {
    if (auth === undefined) return;
    api("/api/profile")
      .then((p) => {
        setName(p.user.firstName);
        if (p.offer) setOffer({ brandColor: "#1d4ed8", ...p.offer });
        setLibrary(p.library ?? []);
        if (!p.offer || !p.library?.length) setTab("offer");
      })
      .catch((e: Error & { status?: number }) => setFatal(e.status === 401 && !auth ? "Open Pagesmith from its Telegram bot." : e.message));
    api("/api/runs").then((r) => setRuns(r.runs)).catch(() => {});
  }, [auth, api]);

  // Poll while anything is in progress.
  const active = runs.some((r) => (r.status === "queued" || r.status === "running") && !r.stalled);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => api("/api/runs").then((r) => setRuns(r.runs)).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [active, api]);

  /* ---- actions ---- */

  async function saveProfile() {
    setBusy(true); setMsg(null);
    try {
      const cleanLib = library.map(stripEmpty) as LibraryItem[];
      await api("/api/profile", { method: "PUT", body: JSON.stringify({ offer: stripEmpty(offer), library: cleanLib }) });
      flash("ok", "Saved. Every one-pager will use this offer and library.");
    } catch (e) { flash("error", (e as Error).message); }
    setBusy(false);
  }

  async function startRun() {
    setBusy(true); setMsg(null);
    try {
      const body = stripEmpty({ ...intake, competitors: intake.competitors.split(",").map((s) => s.trim()).filter(Boolean) });
      await api("/api/runs", { method: "POST", body: JSON.stringify(body) });
      setRuns((await api("/api/runs")).runs);
      setTab("runs");
      flash("ok", "Started. The PDF will arrive in your chat with the bot.");
      setIntake(emptyIntake);
    } catch (e) { flash("error", (e as Error).message); }
    setBusy(false);
  }

  async function retry(id: string) {
    try {
      await api(`/api/runs/${id}/retry`, { method: "POST" });
      setRuns((await api("/api/runs")).runs);
      flash("ok", "Carrying on from where it stopped.");
    } catch (e) { flash("error", (e as Error).message); }
  }

  function addItem(kind: Kind) {
    const prefix = KINDS.find((k) => k.value === kind)!.prefix;
    let n = 1;
    while (library.some((i) => i.id === `${prefix}${n}`)) n++;
    setLibrary([...library, { id: `${prefix}${n}`, kind, text: "", source: "" }]);
  }
  const updateItem = (id: string, patch: Partial<LibraryItem>) => setLibrary(library.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  /* ---- views ---- */

  if (fatal) return <main><div className="center"><h1>Pagesmith</h1><p>{fatal}</p></div></main>;
  if (auth === undefined || !name) return <main><div className="center">Loading…</div></main>;

  const setI = (k: keyof IntakeForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setIntake({ ...intake, [k]: e.target.value });
  const setO = (k: keyof Offer) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setOffer({ ...offer, [k]: e.target.value });
  const intakeReady = intake.buyerCompany && intake.buyerRole && intake.industry && intake.pain;
  const offerReady = offer.seller && offer.product && offer.summary && library.length > 0 && library.every((i) => i.text && i.source);

  return (
    <main>
      <div className="tabs" role="tablist">
        {([["new", "New one-pager"], ["offer", "Offer & library"], ["runs", "Runs"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setMsg(null); }}>{label}</button>
        ))}
      </div>

      {msg && <div className={`banner ${msg.kind}`}>{msg.text}</div>}

      {tab === "new" && (
        <>
          <div className="card">
            <h2>Who's reading it</h2>
            <div className="row">
              <Field label="Company"><input value={intake.buyerCompany} onChange={setI("buyerCompany")} placeholder="Northwind Bank" /></Field>
              <Field label="Their role"><input value={intake.buyerRole} onChange={setI("buyerRole")} placeholder="CFO" /></Field>
            </div>
            <div className="row">
              <Field label="Industry"><input value={intake.industry} onChange={setI("industry")} placeholder="Fintech" /></Field>
              <Field label="Size" optional><input value={intake.size} onChange={setI("size")} placeholder="200-500" /></Field>
            </div>
            <Field label="What it's for">
              <select value={intake.job} onChange={setI("job")}>
                {JOBS.map((j) => <option key={j.value} value={j.value}>{j.label}: {j.hint}</option>)}
              </select>
            </Field>
          </div>

          <div className="card">
            <h2>What they care about</h2>
            <Field label="Their main problem"><textarea value={intake.pain} onChange={setI("pain")} placeholder="Audit prep takes six weeks every quarter" /></Field>
            <Field label="In their own words" optional><input value={intake.painQuote} onChange={setI("painQuote")} placeholder="“We lose a month every quarter to screenshots”" /></Field>
            <Field label="Their likely objection" optional><input value={intake.objection} onChange={setI("objection")} placeholder="Too expensive" /></Field>
            <Field label="Why now" optional><input value={intake.trigger} onChange={setI("trigger")} placeholder="SOC 2 renewal in March" /></Field>
            <Field label="Alternatives they're weighing" optional hint="comma separated"><input value={intake.competitors} onChange={setI("competitors")} placeholder="Vanta, spreadsheets" /></Field>
            <Field label="The next step you want" optional><input value={intake.nextStep} onChange={setI("nextStep")} placeholder="30-min scoping call with your controller, week of Jan 12" /></Field>
          </div>

          <div className="footer-bar">
            <button className="btn" disabled={busy || !intakeReady} onClick={startRun}>{busy ? "Starting…" : "Make the one-pager"}</button>
          </div>
        </>
      )}

      {tab === "offer" && (
        <>
          <div className="card">
            <h2>Your offer</h2>
            <p className="note">Entered once, used for every one-pager.</p>
            <div className="row">
              <Field label="Your company"><input value={offer.seller} onChange={setO("seller")} placeholder="Acme Compliance" /></Field>
              <Field label="Product"><input value={offer.product} onChange={setO("product")} placeholder="Acme Evidence" /></Field>
            </div>
            <Field label="What it does, for whom"><textarea value={offer.summary} onChange={setO("summary")} placeholder="Collects audit evidence automatically from the tools a company already uses." /></Field>
            <Field label="Brand colour"><input type="color" value={offer.brandColor ?? "#1d4ed8"} onChange={setO("brandColor")} /></Field>
          </div>

          <div className="card">
            <h2>Content library</h2>
            <p className="note">The only facts a one-pager may claim. Every number on the page must come from here, with its source.</p>
            {library.map((i) => {
              const k = KINDS.find((x) => x.value === i.kind)!;
              return (
                <div className="item" key={i.id}>
                  <div className="item-head">
                    <span className="tag">{k.label} · {i.id}</span>
                    <button className="btn danger small" onClick={() => setLibrary(library.filter((x) => x.id !== i.id))}>Remove</button>
                  </div>
                  <Field label="Text"><textarea value={i.text} onChange={(e) => updateItem(i.id, { text: e.target.value })} placeholder={k.hint} /></Field>
                  <Field label="Source" hint="where this can be checked"><input value={i.source} onChange={(e) => updateItem(i.id, { source: e.target.value })} placeholder="Contoso case study 2025" /></Field>
                  {(i.kind === "case_study" || i.kind === "quote" || i.kind === "logo") && (
                    <div className="row">
                      <Field label="Customer" optional><input value={i.customer ?? ""} onChange={(e) => updateItem(i.id, { customer: e.target.value })} /></Field>
                      <Field label="Industry" optional><input value={i.industry ?? ""} onChange={(e) => updateItem(i.id, { industry: e.target.value })} /></Field>
                    </div>
                  )}
                </div>
              );
            })}
            <Field label="Add">
              <select value="" onChange={(e) => e.target.value && addItem(e.target.value as Kind)}>
                <option value="">Add an item…</option>
                {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
            </Field>
          </div>

          <div className="footer-bar">
            <button className="btn" disabled={busy || !offerReady} onClick={saveProfile}>{busy ? "Saving…" : "Save offer & library"}</button>
          </div>
        </>
      )}

      {tab === "runs" && (
        <div className="card">
          <h2>Your one-pagers</h2>
          {runs.length === 0 && <p className="note">None yet.</p>}
          {runs.map((r) => {
            const stuck = r.status === "failed" || r.stalled;
            const status = stuck ? (r.error ?? "Stopped") : r.status === "done" ? `Sent to your chat · ${r.total ?? "?"}/100`
              : r.status === "queued" ? "Waiting to start" : STEP_LABELS[r.step ?? "generate"] ?? "Working";
            return (
              <div className="run" key={r.id}>
                <span className={`dot ${stuck ? "failed" : r.status}`} />
                <div className="grow">
                  <div className="who">{r.buyer}</div>
                  <div className="meta">{status} · {new Date(r.created_at).toLocaleString()}</div>
                </div>
                {stuck && <button className="btn small secondary" onClick={() => retry(r.id)}>Try again</button>}
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}

function Field({ label, optional, hint, children }: { label: string; optional?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label>
      <span>{label} {(optional || hint) && <em>{[optional && "optional", hint].filter(Boolean).join(", ")}</em>}</span>
      {children}
    </label>
  );
}

/** Drops empty strings so optional fields are left out rather than sent blank. */
function stripEmpty<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => !(typeof v === "string" && v.trim() === ""))) as Partial<T>;
}
