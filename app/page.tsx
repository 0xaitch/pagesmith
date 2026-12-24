"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LOGIN_LINK, OWNER } from "@/lib/telegram/copy";

/* ---------------- Telegram bridge ---------------- */

interface MainButton {
  setParams(p: { text?: string; color?: string; text_color?: string; is_active?: boolean; is_visible?: boolean }): void;
  onClick(cb: () => void): void;
  offClick(cb: () => void): void;
  showProgress(leaveActive?: boolean): void;
  hideProgress(): void;
}
interface TelegramWebApp {
  initData: string;
  colorScheme?: "light" | "dark";
  ready(): void;
  expand(): void;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  onEvent?(e: string, cb: () => void): void;
  MainButton?: MainButton;
  HapticFeedback?: { notificationOccurred(t: "success" | "error" | "warning"): void; selectionChanged(): void };
}
declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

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

/** Follows Telegram's light or dark theme, and paints Telegram's own header to match. */
function applyTheme(tg: TelegramWebApp | null) {
  const forced = new URLSearchParams(location.search).get("theme"); // for checking both themes in a browser
  const dark = forced ? forced === "dark" : tg?.colorScheme ? tg.colorScheme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const bg = dark ? "#0b0b0f" : "#f5f5f7";
  try { tg?.setHeaderColor?.(bg); tg?.setBackgroundColor?.(bg); } catch { /* older clients */ }
}

/* ---------------- types (mirror lib/onepager/types.ts) ---------------- */

type Kind = "metric" | "case_study" | "quote" | "logo" | "feature" | "objection_answer";
interface LibraryItem { id: string; kind: Kind; text: string; source: string; customer?: string; industry?: string; size?: string }
interface Offer { seller: string; product: string; summary: string; brandColor?: string }
interface RunSummary { id: string; status: "queued" | "running" | "done" | "failed"; buyer: string; step: string | null; total: number | null; error: string | null; stalled: boolean; created_at: string }

const KINDS: { value: Kind; label: string; prefix: string; dot: string; hint: string }[] = [
  { value: "metric", label: "Metric", prefix: "m", dot: "#6b4dff", hint: "Audit prep cut from 6 weeks to 5 days" },
  { value: "case_study", label: "Case study", prefix: "c", dot: "#14a1c4", hint: "Contoso Pay passed SOC 2 Type II on the first attempt" },
  { value: "quote", label: "Quote", prefix: "q", dot: "#e0569b", hint: "We stopped dreading audit season" },
  { value: "feature", label: "Feature", prefix: "f", dot: "#149a52", hint: "Connects to 120+ tools in a day" },
  { value: "objection_answer", label: "Objection answer", prefix: "o", dot: "#e08a00", hint: "Pays for itself in the first audit" },
  { value: "logo", label: "Customer logo", prefix: "l", dot: "#7d7d8a", hint: "Contoso Pay" },
];

const JOBS: { value: string; label: string; hint: string; icon: React.ReactNode }[] = [
  { value: "executive_brief", label: "Executive brief", hint: "For the person who signs", icon: <IconCrown /> },
  { value: "champion_kit", label: "Champion kit", hint: "Helps your contact sell it internally", icon: <IconMegaphone /> },
  { value: "technical_fit", label: "Technical fit", hint: "For the people who'll run it", icon: <IconCog /> },
  { value: "comparison", label: "Comparison", hint: "Against what else they're weighing", icon: <IconScale /> },
  { value: "recap", label: "Meeting recap", hint: "What was agreed, what's next", icon: <IconNotes /> },
];

/** Where a run is, as one of four stages. */
const STAGES = ["Writing", "Skim test", "Scoring", "Sending"];
const stageOf = (step: string | null) => ({ generate: 0, revise: 0, skim: 1, judge: 2, done: 3 } as Record<string, number>)[step ?? "generate"] ?? 0;

const emptyIntake = {
  buyerCompany: "", buyerRole: "", industry: "", size: "", job: "executive_brief",
  pain: "", painQuote: "", objection: "", trigger: "", competitors: "", nextStep: "",
};
type IntakeForm = typeof emptyIntake;
type Tab = "new" | "library" | "runs";

/* ---------------- app ---------------- */

export default function Home() {
  const [auth, setAuth] = useState<string | null | undefined>(undefined);
  const tgRef = useRef<TelegramWebApp | null>(null);
  const [name, setName] = useState("");
  const [fatal, setFatal] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [tab, setTab] = useState<Tab>("new");
  const [offer, setOffer] = useState<Offer>({ seller: "", product: "", summary: "", brandColor: "#6b4dff" });
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [intake, setIntake] = useState<IntakeForm>(emptyIntake);
  const [more, setMore] = useState(false);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [hasTgButton, setHasTgButton] = useState(false);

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
  const tick = () => tgRef.current?.HapticFeedback?.selectionChanged();
  const notify = useCallback((kind: "ok" | "error", text: string) => {
    setToast({ kind, text });
    tgRef.current?.HapticFeedback?.notificationOccurred(kind === "ok" ? "success" : "error");
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    applyTheme(null);
    waitForTelegram().then((tg) => {
      tgRef.current = tg;
      if (tg) {
        document.documentElement.classList.add("tg");
        tg.ready();
        tg.expand();
        applyTheme(tg);
        tg.onEvent?.("themeChanged", () => applyTheme(tg));
        setHasTgButton(!!tg.MainButton && !!tg.initData);
      }
      setAuth(tg?.initData || null);
    });
  }, []);

  useEffect(() => {
    if (auth === undefined) return;
    api("/api/profile")
      .then((p) => {
        setName(p.user.firstName);
        if (p.offer) setOffer({ brandColor: "#6b4dff", ...p.offer });
        setLibrary(p.library ?? []);
        if (!p.offer || !p.library?.length) setTab("library");
      })
      .catch((e: Error & { status?: number }) => {
        if (e.status === 401 && !auth) setNeedsLogin(true); // on the website, not signed in yet
        else setFatal(e.message);
      });
    api("/api/runs").then((r) => setRuns(r.runs)).catch(() => {});
  }, [auth, api, loadKey]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setName(""); setRuns([]); setLibrary([]); setNeedsLogin(true);
  }

  const active = runs.some((r) => (r.status === "queued" || r.status === "running") && !r.stalled);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => api("/api/runs").then((r) => setRuns(r.runs)).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [active, api]);

  /* ---- actions ---- */

  const saveProfile = useCallback(async () => {
    setBusy(true);
    try {
      await api("/api/profile", { method: "PUT", body: JSON.stringify({ offer: stripEmpty(offer), library: library.map(stripEmpty) }) });
      notify("ok", "Saved. Every one-pager will use this.");
    } catch (e) { notify("error", (e as Error).message); }
    setBusy(false);
  }, [api, offer, library, notify]);

  const startRun = useCallback(async () => {
    setBusy(true);
    try {
      const body = stripEmpty({ ...intake, competitors: intake.competitors.split(",").map((s) => s.trim()).filter(Boolean) });
      await api("/api/runs", { method: "POST", body: JSON.stringify(body) });
      setRuns((await api("/api/runs")).runs);
      setTab("runs");
      setIntake(emptyIntake);
      setMore(false);
      notify("ok", "On it. The PDF will land in your chat.");
    } catch (e) { notify("error", (e as Error).message); }
    setBusy(false);
  }, [api, intake, notify]);

  async function retry(id: string) {
    try {
      await api(`/api/runs/${id}/retry`, { method: "POST" });
      setRuns((await api("/api/runs")).runs);
      notify("ok", "Picking it up from where it stopped.");
    } catch (e) { notify("error", (e as Error).message); }
  }

  function addItem(kind: Kind) {
    tick();
    const prefix = KINDS.find((k) => k.value === kind)!.prefix;
    let n = 1;
    while (library.some((i) => i.id === `${prefix}${n}`)) n++;
    setLibrary([...library, { id: `${prefix}${n}`, kind, text: "", source: "" }]);
  }
  const updateItem = (id: string, patch: Partial<LibraryItem>) => setLibrary(library.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const intakeReady = !!(intake.buyerCompany.trim() && intake.buyerRole.trim() && intake.pain.trim());
  const offerReady = !!(offer.seller && offer.product && offer.summary && library.length > 0 && library.every((i) => i.text && i.source));

  /* ---- Telegram's own bottom button, when inside Telegram ---- */

  const primary = tab === "new"
    ? { text: busy ? "Starting…" : "Make the one-pager", enabled: intakeReady && !busy, run: startRun }
    : tab === "library"
      ? { text: busy ? "Saving…" : "Save offer & library", enabled: offerReady && !busy, run: saveProfile }
      : null;
  const primaryRef = useRef(primary);
  primaryRef.current = primary;

  useEffect(() => {
    const mb = tgRef.current?.MainButton;
    if (!mb || !hasTgButton) return;
    const onClick = () => { const p = primaryRef.current; if (p?.enabled) p.run(); };
    mb.onClick(onClick);
    return () => mb.offClick(onClick);
  }, [hasTgButton]);

  useEffect(() => {
    const mb = tgRef.current?.MainButton;
    if (!mb || !hasTgButton) return;
    const dark = document.documentElement.dataset.theme === "dark";
    if (!primary || !name) { mb.setParams({ is_visible: false }); return; }
    mb.setParams({
      text: primary.text, is_visible: true, is_active: primary.enabled,
      color: primary.enabled ? (dark ? "#8a70ff" : "#6b4dff") : (dark ? "#25252e" : "#d4d4dc"),
      text_color: "#ffffff",
    });
    if (busy) mb.showProgress(false); else mb.hideProgress();
  }, [primary?.text, primary?.enabled, busy, name, hasTgButton]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- views ---- */

  if (fatal) {
    return (
      <main className="state"><div>
        <img src="/icon.svg" alt="" />
        <h1>Pagesmith</h1>
        <p>{fatal}</p>
      </div></main>
    );
  }
  if (needsLogin) {
    return <Login onDone={() => { setNeedsLogin(false); setLoadKey((k) => k + 1); }} />;
  }
  if (auth === undefined || !name) {
    return (
      <main className="app">
        <div className="header"><img src="/icon.svg" alt="" /><div style={{ flex: 1 }}><div className="skeleton" style={{ width: 120, marginBottom: 8 }} /><div className="skeleton" style={{ width: 180, height: 10 }} /></div></div>
        <div className="card"><div className="skeleton" style={{ marginBottom: 12 }} /><div className="skeleton" style={{ width: "70%" }} /></div>
      </main>
    );
  }

  const setI = (k: keyof IntakeForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setIntake({ ...intake, [k]: e.target.value });
  const setO = (k: keyof Offer) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setOffer({ ...offer, [k]: e.target.value });
  const working = runs.filter((r) => (r.status === "queued" || r.status === "running") && !r.stalled).length;

  return (
    <main className="app">
      <header className="header">
        <img src="/icon.svg" alt="" />
        <div>
          <h1>Pagesmith</h1>
          <p>{greeting()}, {name}. Who are we writing for?</p>
        </div>
        {!auth && <button className="btn ghost" style={{ marginLeft: "auto" }} onClick={logout}>Log out</button>}
      </header>

      <nav className="segmented" role="tablist">
        {([["new", "New page"], ["library", "Library"], ["runs", "Runs"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { tick(); setTab(t); }}>
            {label}{t === "runs" && working > 0 && <span className="count">{working}</span>}
          </button>
        ))}
      </nav>

      {tab === "new" && (
        <>
          <section className="section">
            <div className="section-head"><h2>Who's it for</h2></div>
            <div className="card">
              <div className="row">
                <Field label="Company"><input className="input" value={intake.buyerCompany} onChange={setI("buyerCompany")} placeholder="Northwind Bank" /></Field>
                <Field label="Their role"><input className="input" value={intake.buyerRole} onChange={setI("buyerRole")} placeholder="CFO" /></Field>
              </div>
              <Field label="Their main problem">
                <textarea className="textarea" value={intake.pain} onChange={setI("pain")} placeholder="Audit prep eats six weeks every quarter" />
              </Field>
            </div>
            <p className="lead" style={{ margin: "10px 4px 0" }}>That's all it needs. Everything else is optional.</p>
          </section>

          <section className="section">
            <button className="disclosure" aria-expanded={more} onClick={() => { tick(); setMore(!more); }}>
              <IconPlus /> {more ? "Less context" : "Add more context"}
              <span style={{ marginLeft: "auto", fontWeight: 450, color: "var(--faint)", fontSize: 13 }}>sharper pages</span>
            </button>
            {more && (
              <div className="card" style={{ marginTop: 10, animation: "rise .2s ease both" }}>
                <Field label="Type of page" hint={JOBS.find((j) => j.value === intake.job)?.hint.toLowerCase()}>
                  <div className="chips">
                    {JOBS.map((j) => (
                      <button key={j.value} type="button" className="chip" aria-pressed={intake.job === j.value} onClick={(e) => { e.preventDefault(); tick(); setIntake({ ...intake, job: j.value }); }}>
                        {j.icon}{j.label}
                      </button>
                    ))}
                  </div>
                </Field>
                <div className="row">
                  <Field label="Industry" optional><input className="input" value={intake.industry} onChange={setI("industry")} placeholder="Fintech" /></Field>
                  <Field label="Size" optional><input className="input" value={intake.size} onChange={setI("size")} placeholder="200–500" /></Field>
                </div>
                <Field label="The next step you want" optional><input className="input" value={intake.nextStep} onChange={setI("nextStep")} placeholder="30-min call with their controller, week of Jan 12" /></Field>
                <Field label="What they'll push back on" optional><input className="input" value={intake.objection} onChange={setI("objection")} placeholder="Too expensive" /></Field>
                <Field label="Why now" optional><input className="input" value={intake.trigger} onChange={setI("trigger")} placeholder="SOC 2 renewal in March" /></Field>
                <Field label="In their own words" optional><input className="input" value={intake.painQuote} onChange={setI("painQuote")} placeholder="“We lose a month every quarter to screenshots”" /></Field>
                <Field label="Alternatives they're weighing" optional hint="comma separated"><input className="input" value={intake.competitors} onChange={setI("competitors")} placeholder="Vanta, spreadsheets" /></Field>
              </div>
            )}
          </section>
        </>
      )}

      {tab === "library" && (
        <>
          <section className="section">
            <div className="section-head"><h2>Your offer</h2><span>set once</span></div>
            <div className="card">
              <div className="row">
                <Field label="Your company"><input className="input" value={offer.seller} onChange={setO("seller")} placeholder="Acme Compliance" /></Field>
                <Field label="Product"><input className="input" value={offer.product} onChange={setO("product")} placeholder="Acme Evidence" /></Field>
              </div>
              <Field label="What it does, and for whom">
                <textarea className="textarea" value={offer.summary} onChange={setO("summary")} placeholder="Collects audit evidence automatically from the tools a company already uses." />
              </Field>
              <Field label="Brand colour">
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <input type="color" value={offer.brandColor ?? "#6b4dff"} onChange={setO("brandColor")} style={{ width: 44, height: 44, border: 0, borderRadius: 12, padding: 0, background: "none", cursor: "pointer" }} />
                  <input className="input" value={offer.brandColor ?? ""} onChange={setO("brandColor")} placeholder="#6b4dff" style={{ fontVariantNumeric: "tabular-nums" }} />
                </div>
              </Field>
            </div>
          </section>

          <section className="section">
            <div className="section-head"><h2>Content library</h2><span>{library.length} {library.length === 1 ? "item" : "items"}</span></div>
            <p className="lead">The only facts a page may claim. Every number needs a source you could show the buyer.</p>
            {library.length === 0 && (
              <div className="empty"><b>Nothing here yet</b>Add a metric or a customer story to start.</div>
            )}
            {library.map((i) => {
              const k = KINDS.find((x) => x.value === i.kind)!;
              return (
                <div className="item" key={i.id}>
                  <div className="item-head">
                    <span className="kind"><i style={{ background: k.dot }} />{k.label}</span>
                    <span className="item-id">{i.id}</span>
                    <button className="icon-btn" aria-label="Remove" onClick={() => { tick(); setLibrary(library.filter((x) => x.id !== i.id)); }}><IconTrash /></button>
                  </div>
                  <Field label={i.kind === "quote" ? "Quote" : i.kind === "logo" ? "Customer" : "Claim"}>
                    <textarea className="textarea" style={{ minHeight: 60 }} value={i.text} onChange={(e) => updateItem(i.id, { text: e.target.value })} placeholder={k.hint} />
                  </Field>
                  <Field label="Source" hint="where it can be checked">
                    <input className="input" value={i.source} onChange={(e) => updateItem(i.id, { source: e.target.value })} placeholder="Contoso case study, 2025" />
                  </Field>
                  {(i.kind === "case_study" || i.kind === "quote" || i.kind === "logo") && (
                    <div className="row" style={{ marginTop: 14 }}>
                      <Field label="Customer" optional><input className="input" value={i.customer ?? ""} onChange={(e) => updateItem(i.id, { customer: e.target.value })} /></Field>
                      <Field label="Industry" optional><input className="input" value={i.industry ?? ""} onChange={(e) => updateItem(i.id, { industry: e.target.value })} /></Field>
                    </div>
                  )}
                </div>
              );
            })}
            <div className="chips" style={{ marginTop: 4 }}>
              {KINDS.map((k) => (
                <button key={k.value} className="chip" onClick={() => addItem(k.value)}><IconPlus />{k.label}</button>
              ))}
            </div>
          </section>
        </>
      )}

      {tab === "runs" && (
        <section className="section">
          <div className="section-head"><h2>Your one-pagers</h2>{active && <span>updating live</span>}</div>
          {runs.length === 0 && (
            <div className="empty"><b>No pages yet</b>Your first one will show up here while it's being written.</div>
          )}
          {runs.map((r) => {
            const stuck = r.status === "failed" || r.stalled;
            const stage = r.status === "done" ? 4 : r.status === "queued" ? -1 : stageOf(r.step);
            const pill = stuck ? <span className="pill stopped">Stopped</span>
              : r.status === "done" ? <span className="pill done">Sent · <span className="score">{r.total ?? "?"}/100</span></span>
              : r.status === "queued" ? <span className="pill waiting"><span className="pulse" />Queued</span>
              : <span className="pill working"><span className="pulse" />{STAGES[stage]}</span>;
            return (
              <div className="run" key={r.id}>
                <div className="run-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="run-who">{r.buyer}</div>
                    <div className="run-when">{timeAgo(r.created_at)}</div>
                  </div>
                  {pill}
                </div>
                {!stuck && r.status !== "done" && (
                  <div className="steps">
                    {STAGES.map((s, n) => <span key={s} className={`step ${n < stage ? "done" : n === stage ? "now" : ""}`}>{s}</span>)}
                  </div>
                )}
                {r.status === "done" && !auth && (
                  <div className="run-actions"><a className="btn ghost" href={`/api/runs/${r.id}/pdf`} download><IconDownload />Download PDF</a></div>
                )}
                {stuck && (
                  <>
                    <div className="run-error">{r.error ?? "It stopped before finishing. Your progress is saved."}</div>
                    <div className="run-actions"><button className="btn ghost" onClick={() => retry(r.id)}>Try again</button></div>
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}

      {!hasTgButton && primary && (
        <div className="dock">
          <button className="btn" disabled={!primary.enabled} onClick={primary.run}>{primary.text}</button>
        </div>
      )}

      {toast && <div className={`toast ${toast.kind === "error" ? "error" : ""}`} role="status">{toast.text}</div>}
    </main>
  );
}

/* ---------------- website sign-in ---------------- */

const LOGIN_PROBLEMS: Record<string, string> = {
  expired: "That login link has expired. Ask the bot for a new one.",
  used: "That login link was already used. Ask the bot for a new one.",
  invalid: "That login link didn't work. Ask the bot for a new one.",
};

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    const problem = new URLSearchParams(location.search).get("login");
    if (problem) { setError(LOGIN_PROBLEMS[problem] ?? LOGIN_PROBLEMS.invalid); history.replaceState(null, "", "/"); }
  }, []);

  // After they tap the bot's login button (often in a new tab), carry on here too.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      const r = await fetch("/api/profile").catch(() => null);
      if (r?.ok) onDone();
    }, 3000);
    return () => clearInterval(t);
  }, [waiting, onDone]);

  return (
    <main className="landing">
      <div className="landing-inner">
        <img src="/icon.svg" alt="" className="landing-logo" />
        <h1>One-pagers written for one buyer.</h1>
        <p className="landing-sub">Tell Pagesmith who you're selling to and what's hurting. It writes the page, checks every claim against your sources, scores it, and hands you the PDF.</p>
        <ol className="landing-steps">
          <li><span><b>Add your offer</b> and the facts you can back up, once.</span></li>
          <li><span><b>Name the buyer</b> and their main problem.</span></li>
          <li><span><b>Get the PDF</b>, here and in Telegram, usually within minutes.</span></li>
        </ol>
        <div className="landing-cta">
          <a className="btn" href={LOGIN_LINK} target="_blank" rel="noreferrer" onClick={() => { setWaiting(true); setError(null); }}><IconTelegram />Log in with Telegram</a>
          <p className="landing-hint">{waiting
            ? "Now tap Start in the Pagesmith chat, then the “Log in to the website” button it sends you."
            : "Opens the Pagesmith bot, which sends you a one-time login button."}</p>
        </div>
        {error && <p className="landing-error">{error}</p>}
        <p className="landing-foot">Free to use. Questions or feedback? Message <a href={`https://t.me/${OWNER.slice(1)}`} target="_blank" rel="noreferrer">{OWNER}</a>.</p>
      </div>
    </main>
  );
}

/* ---------------- bits ---------------- */

function Field({ label, optional, hint, children }: { label: string; optional?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}{(optional || hint) && <em>{[optional && "optional", hint].filter(Boolean).join(" · ")}</em>}</span>
      {children}
    </label>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? "Up late" : h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Drops empty strings so optional fields are left out rather than sent blank. */
function stripEmpty<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => !(typeof v === "string" && v.trim() === ""))) as Partial<T>;
}

/* ---------------- icons (1.75px stroke, 24px grid) ---------------- */

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
function IconTelegram() { return <Svg><path d="M21 4 3 11l6 2.5M21 4l-3.5 16-8.5-6.5M21 4 9 13.5V19l3-3" /></Svg>; }
function IconDownload() { return <Svg><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></Svg>; }
function IconPlus() { return <Svg><path d="M12 5v14M5 12h14" /></Svg>; }
function IconTrash() { return <Svg><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></Svg>; }
function IconCrown() { return <Svg><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5L3 8z" /></Svg>; }
function IconMegaphone() { return <Svg><path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1zM17 9a4 4 0 0 1 0 6" /></Svg>; }
function IconCog() { return <Svg><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" /></Svg>; }
function IconScale() { return <Svg><path d="M12 4v16M7 20h10M5 8h14M5 8l-3 6a3 3 0 0 0 6 0L5 8zM19 8l-3 6a3 3 0 0 0 6 0l-3-6z" /></Svg>; }
function IconNotes() { return <Svg><path d="M8 4h8l4 4v12H4V4h4zM8 12h8M8 16h5" /></Svg>; }
