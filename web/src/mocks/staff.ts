// The staff console's half of the demo. The demo build copies the classic staff console
// (services/gateway/static/classic) into demo-dist/classic and loads this file before it, so
// the console runs against sample data instead of the bank's API.
//
// It shares the customer app's demo record (bank.ts): a payment held in the customer app is a
// case on the fraud desk here, and releasing or cancelling it moves the money there. The rules
// and rate limits shown on the System page are the real files, parsed at build time.
import { parse } from "yaml";
import rulesYaml from "../../../services/risk/config/rules.yaml?raw";
import limitsYaml from "../../../services/ratelimit/config/policies.yaml?raw";
import * as fx from "./fixtures";
import { acct, complete, load, readStore, save, startOver } from "./bank";
import type { Payment } from "@/lib/types";

const RULES = parse(rulesYaml), LIMITS = parse(limitsYaml);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fail = (status: number, error: string, message: string) => json(status, { error, message });
const rupees = (paise: number) => (paise / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });

// ---------------------------------------------------------------- the staff console's own records

type Staff = {
  cases: Record<string, { status: string; resolution?: string; note?: string; resolved_by?: string; resolved_at?: string }>;
  approvals: any[];
  faults: { down: boolean; blocked: string[]; since: number | null; clearedAt: number | null; hintsAtClear: number };
  businessDate: string;
  notify: any;
  people: any[];
};

const freshStaff = (): Staff => ({
  cases: {},
  approvals: [
    { approval_id: "ap-2", action: "UNFREEZE_ACCOUNT", target_id: "acc-4417-mule", status: "PENDING", created_at: ago(35), requested_by: "analyst-priya",
      reason: "The customer came to the branch with ID. The incoming payments were refunds from a housing society, not a mule ring." },
    { approval_id: "ap-1", action: "UNFREEZE_ACCOUNT", target_id: "acc-2210-froz", status: "APPROVED", created_at: ago(60 * 30), requested_by: "analyst-dev",
      decided_by: "admin-rahul", reason: "Account frozen after a 'This wasn't me' report; the customer confirmed the payment was theirs." },
  ],
  faults: { down: false, blocked: [], since: null, clearedAt: null, hintsAtClear: 0 },
  businessDate: new Date().toISOString().slice(0, 10),
  notify: { email_enabled: true, rcs_enabled: true, email_provider: "auto", configured: { gmail: true, brevo: true, rcs: false },
    today: { gmail: 38, brevo: 0, rcs_simulated: 21 }, updated_by: "staff:admin-rahul" },
  people: [
    { customer_id: "c-vikram", cif_number: "CIF00018301", full_name: "Vikram Nair", email: "vikram.nair@example.com", phone: "+919845012345", kyc_status: "PENDING",
      docs: [
        { document_id: "doc-v1", doc_type: "PAN", status: "PENDING", content_type: "image/jpeg", size_bytes: 412_000, uploaded_at: ago(50), same_file_other_customers: 0 },
        { document_id: "doc-v2", doc_type: "ADDRESS_PROOF", status: "PENDING", content_type: "application/pdf", size_bytes: 880_000, uploaded_at: ago(48), same_file_other_customers: 0 },
      ],
      accounts: [{ account_id: "acc-vikram", account_number: "500100018301", product_type: "SAVINGS", status: "PENDING_KYC" }] },
    { customer_id: "c-fatima", cif_number: "CIF00018305", full_name: "Fatima Sheikh", email: "fatima.s@example.com", phone: "+919900112233", kyc_status: "PENDING",
      docs: [
        { document_id: "doc-f1", doc_type: "PAN", status: "PENDING", content_type: "image/png", size_bytes: 230_000, uploaded_at: ago(20), same_file_other_customers: 2 },
      ],
      accounts: [{ account_id: "acc-fatima", account_number: "500100018305", product_type: "SAVINGS", status: "PENDING_KYC" }] },
  ],
});

let staff: Staff = freshStaff();
function sync() {
  load();
  const s = readStore();
  if (s?.staff) staff = s.staff;
}
const keep = () => save({ staff });

// ---------------------------------------------------------------- cases

/** Cases that aren't tied to one payment: what the Flink job and customers reported. */
const STANDING = [
  { case_id: "case-mule", case_number: "FR-2026-0039", type: "MULE_FAN_IN", severity: "HIGH", created_at: ago(18), customer_id: "c-4417", account_id: "acc-4417-mule",
    summary: "Flink: 6 different customers paid account 5001 0003 4417 within 10 minutes. The account was frozen automatically.", reasons: ["MULE_FAN_IN", "VELOCITY_BURST"] },
  { case_id: "case-ato", case_number: "FR-2026-0031", type: "ACCOUNT_TAKEOVER", severity: "CRITICAL", created_at: ago(60 * 26), customer_id: "c-2210", account_id: "acc-2210-froz",
    summary: "Customer pressed 'This wasn't me' on a ₹45,000 payment. Payment cancelled, account frozen.", reasons: ["IMPOSSIBLE_TRAVEL", "NEW_DEVICE"],
    resolved: { status: "RESOLVED", resolution: "CONFIRMED_FRAUD", resolved_by: "analyst-dev", note: "Login from a new device in another country minutes after a local one." } },
  { case_id: "case-struct", case_number: "FR-2026-0027", type: "STRUCTURING", severity: "MEDIUM", created_at: ago(60 * 52), customer_id: "c-1907", account_id: "acc-1907",
    summary: "Flink: 3 payments between ₹47,500 and ₹49,999 within an hour.", reasons: ["STRUCTURING"],
    resolved: { status: "RESOLVED", resolution: "FALSE_POSITIVE", resolved_by: "analyst-priya", note: "Three instalments to a builder, matching the sale agreement on file." } },
];

/** Every payment the risk engine held is a case, open until an analyst decides. */
function paymentCases() {
  return fx.payments.filter((p) => p.risk_decision === "HOLD").map((p, i) => {
    const id = `case-${p.txn_id.slice(0, 8)}`;
    const decided = staff.cases[id];
    return {
      case_id: id, case_number: `FR-2026-${String(41 + i).padStart(4, "0")}`, type: "PAYMENT_HELD", severity: (p.risk_score ?? 0) >= 80 ? "HIGH" : "MEDIUM",
      created_at: p.created_at, customer_id: fx.me.customer_id, account_id: p.from_account_id, payment: p, reasons: p.risk_reasons,
      summary: `${rupees(p.amount)} from ${fx.me.full_name} to ${p.to_display_name}, risk score ${p.risk_score}.`,
      status: p.status === "HELD" ? "OPEN" : "RESOLVED",
      ...(p.status === "HELD" ? {} : decided || { resolution: p.status === "COMPLETED" ? "FALSE_POSITIVE" : "CONFIRMED_FRAUD", resolved_by: "customer" }),
    };
  });
}

function allCases() {
  const standing = STANDING.map(({ resolved, ...c }) => Object.assign({}, c, { status: "OPEN" }, resolved, staff.cases[c.case_id]) as any);
  return [...paymentCases(), ...standing].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function timeline(c: any) {
  const t = [{ event_type: "CASE_OPENED", created_at: c.created_at, actor: c.type === "PAYMENT_HELD" ? "risk-detection" : c.type === "ACCOUNT_TAKEOVER" ? "customer" : "fraud-alert",
    detail: { summary: c.summary } }];
  if (c.type === "MULE_FAN_IN") t.push({ event_type: "ACCOUNT_FROZEN", created_at: c.created_at, actor: "fraud-alert", detail: { summary: "Frozen automatically; it can't send or receive." } });
  if (c.status === "RESOLVED") t.push({ event_type: "CASE_RESOLVED", created_at: c.resolved_at || c.created_at, actor: c.resolved_by || "analyst", detail: { note: c.note || c.resolution_note } as any });
  return t;
}

function resolve(caseId: string, body: any, who: string) {
  const c = allCases().find((x) => x.case_id === caseId);
  if (!c) return fail(404, "NOT_FOUND", "No such case.");
  if (c.status === "RESOLVED") return fail(409, "ALREADY_RESOLVED", "This case is already resolved.");
  const pay = (c as any).payment as Payment | undefined;
  if (pay) {
    if (body.resolution === "FALSE_POSITIVE") {
      pay.status = "COMPLETED";
      complete(pay, true);
      fx.inbox.unshift({ id: `n${Date.now()}`, type: "TXN", title: "Your payment was released", read: false, created_at: new Date().toISOString(),
        body: `An analyst checked ${rupees(pay.amount)} to ${pay.to_display_name} and released it.` });
    } else {
      Object.assign(pay, { status: "DECLINED", decline_code: "FRAUD_CONFIRMED", decline_message: "An analyst cancelled this payment as suspected fraud. The money is back in your account." });
      const a = acct(pay.from_account_id); if (a) a.available_balance! += pay.amount;
      fx.inbox.unshift({ id: `n${Date.now()}`, type: "FRAUD", title: "A payment was cancelled", read: false, created_at: new Date().toISOString(),
        body: `${rupees(pay.amount)} to ${pay.to_display_name} was cancelled after a review. The money is back in your account.` });
    }
  }
  staff.cases[caseId] = { status: "RESOLVED", resolution: body.resolution, note: body.note, resolved_by: who, resolved_at: new Date().toISOString() };
  keep();
  return json(200, { ok: true });
}

// ---------------------------------------------------------------- alerts and analytics

function alerts() {
  const held = paymentCases().filter((c) => c.status === "OPEN").map((c) => ({
    alert_id: `al-${c.case_id}`, type: "PAYMENT_HELD", severity: c.severity, title: `Payment held: ${rupees(c.payment.amount)} to ${c.payment.to_display_name}`, created_at: c.created_at,
    case_id: c.case_id, detail: { reasons: c.reasons } }));
  return [...held,
    { alert_id: "al-mule", type: "MULE_FAN_IN", severity: "HIGH", title: "Mule account suspected: 6 senders in 10 minutes", created_at: ago(18), case_id: "case-mule", detail: { reasons: ["MULE_FAN_IN"] } },
    { alert_id: "al-decl", type: "DECLINE_BURST", severity: "MEDIUM", title: "5 declined payments in a minute from one account", created_at: ago(44), detail: { reasons: ["DECLINE_BURST"] } },
    { alert_id: "al-travel", type: "LOGIN_ANOMALY", severity: "MEDIUM", title: `Impossible travel: ${fx.me.full_name}`, created_at: ago(60 * 90), detail: { reasons: ["IMPOSSIBLE_TRAVEL"] } },
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Per-minute windows, as the Flink job writes them to analytics-results. */
function windows() {
  const now = Math.floor(Date.now() / 60_000);
  return Array.from({ length: 10 }, (_, k) => {
    const m = now - k - 1, wave = Math.sin(m / 3) * 0.5 + 0.5, n = Math.round(380 + wave * 260 + ((m * 7919) % 41));
    const declined = Math.round(n * 0.031), held = Math.round(n * 0.006), limited = Math.round(n * 0.012);
    const at = (x: number) => new Date(x * 60_000).toTimeString().slice(0, 5);
    return { window: `${at(m)} to ${at(m + 1)}`, payments: n, completed: n - declined - held - limited, declined, held, rate_limited: limited,
      blocked: Math.round(n * 0.002), unique_customers: Math.round(n * 0.62), amount_completed: rupees((n - declined) * 154_300) };
  });
}

function analytics() {
  const counts: Record<string, any> = {};
  for (const c of allCases()) { const k = `${c.status}|${c.severity}`; counts[k] = counts[k] || { status: c.status, severity: c.severity, n: 0 }; counts[k].n++; }
  return { cases: Object.values(counts), pending_approvals: staff.approvals.filter((a) => a.status === "PENDING").length, windows: windows() };
}

// ---------------------------------------------------------------- branch desk

const asha = () => ({ ...fx.me, docs: [
  { document_id: "doc-a1", doc_type: "PAN", status: "APPROVED", content_type: "image/jpeg", size_bytes: 388_000, uploaded_at: ago(60 * 400), decided_by: "staff:kyc-anita", same_file_other_customers: 0 },
  { document_id: "doc-a2", doc_type: "ADDRESS_PROOF", status: "APPROVED", content_type: "application/pdf", size_bytes: 702_000, uploaded_at: ago(60 * 399), decided_by: "staff:kyc-anita", same_file_other_customers: 0 },
], accounts: fx.accounts });
const people = () => [asha(), ...staff.people];
const person = (id: string) => people().find((p) => p.customer_id === id);
const card = ({ docs, accounts, ...c }: any) => c;
const docOut = (d: any) => ({ ...d, has_file: false });

function verify(p: any) {
  p.kyc_status = "VERIFIED";
  p.accounts.forEach((a: any) => { if (a.status === "PENDING_KYC") a.status = "ACTIVE"; });
}

function cashDeposit(body: any) {
  const a = fx.accounts.find((x) => x.account_number === body.account_number);
  if (a) {
    a.available_balance! += body.amount; a.ledger_balance! += body.amount;
    fx.entries.unshift({ entry_id: `e${Date.now()}`, created_at: new Date().toISOString(), description: "Cash deposit at the branch", txn_type: "CASH_DEPOSIT",
      amount: body.amount, balance_after: a.ledger_balance!, account_id: a.account_id } as any);
    fx.inbox.unshift({ id: `n${Date.now()}`, type: "TXN", title: "Cash deposited", read: false, created_at: new Date().toISOString(),
      body: `${rupees(body.amount)} was deposited at the branch into your account ending ${a.account_number.slice(-4)}.` });
  }
  keep();
  return json(201, { ok: true });
}

// ---------------------------------------------------------------- DynaStore

const NODES = ["dynastore-0", "dynastore-1", "dynastore-2"];
function hints() {
  const f = staff.faults, now = Date.now();
  if (f.since) return Math.min(640, Math.round(((now - f.since) / 1000) * 6.5));
  if (f.clearedAt) return Math.max(0, Math.round(f.hintsAtClear - ((now - f.clearedAt) / 1000) * 40));   // handoff drains them
  return 0;
}
function dynastore() {
  const f = staff.faults;
  return { node_id: "dynastore-0", n: 3, r: 2, w: 2, keys: 1840 + fx.payments.length * 23, pending_hints: hints(),
    simulated_down: f.down, blocked_peers: f.blocked,
    nodes: NODES.map((id, k) => ({ node_id: id, address: `${id}.dynastore.bank.svc:7000`, alive: true, is_self: k === 0 })),
    ownership: { "dynastore-0": 0.338, "dynastore-1": 0.329, "dynastore-2": 0.333 } };
}
function setFaults(body: any) {
  const f = staff.faults, faulty = !!body.down || (body.blocked_peers || []).length > 0;
  if (faulty && !f.since) { f.since = Date.now(); f.clearedAt = null; }
  if (!faulty && f.since) { f.hintsAtClear = hints(); f.clearedAt = Date.now(); f.since = null; }
  f.down = !!body.down; f.blocked = body.blocked_peers || [];
  keep();
  return json(200, dynastore());
}
function readKey(key: string) {
  const replicas = (value: unknown) => {
    const cut = staff.faults.down || staff.faults.blocked.length > 0;
    return NODES.map((n, k) => ({ node: n, value: cut && k === 2 ? "(unreachable)" : value, version: `{dynastore-0: ${12 + k}, dynastore-1: ${9 + k}}` }));
  };
  const known: [RegExp, unknown][] = [
    [/^rl:/, { kind: "PN-counter", value: 3, per_node: { "dynastore-0": { p: 2, n: 0 }, "dynastore-1": { p: 1, n: 0 } }, ttl_seconds: 120 }],
    [/^feat:avg:/, { kind: "register", value: { n: 42, mean: 1850.0 }, ttl_seconds: 7_776_000 }],
    [/^feat:/, { kind: "PN-counter", value: 2, ttl_seconds: 120 }],
    [/^seen:/, { kind: "register", value: ago(60 * 24 * 12), ttl_seconds: 31_536_000 }],
    [/^sig:/, { kind: "register", value: ago(4), ttl_seconds: 1800 }],
    [/^deny:/, { kind: "register", value: { by: "analyst-dev", case: "FR-2026-0031" }, ttl_seconds: 2_592_000 }],
  ];
  const hit = known.find(([re]) => re.test(key));
  if (!hit) return fail(404, "NOT_FOUND", "No value under that key.");
  const v = hit[1] as any;
  return json(200, { key, ...v, quorum: "R=2 of N=3", replicas: replicas(v.value) });
}

// ---------------------------------------------------------------- the API

async function handle(req: Request, url: URL): Promise<Response> {
  const m = req.method, p = url.pathname.replace(/^.*?\/api/, "");
  const body: any = m === "GET" ? null : await req.clone().json().catch(() => null);
  const who = (req.headers.get("Authorization") || "").replace(/^Bearer demo-staff:/, "") || "demo";
  let x: RegExpMatchArray | null;
  const is = (method: string, re: RegExp) => (m === method ? p.match(re) : null);

  if (is("POST", /^\/staff\/login$/)) {
    const id = String(body?.staff_id || "demo").trim() || "demo";
    return json(200, { access_token: `demo-staff:${id}`, staff_id: id, role: "ADMIN" });
  }
  if (is("POST", /^\/staff\/logout$/)) return json(200, {});
  if (p.startsWith("/auth/") || p.startsWith("/me")) {
    return fail(403, "DEMO", "In this demo, customer banking is in the new app. Go back and choose 'Try the demo as Asha'.");
  }

  // fraud desk
  if (is("GET", /^\/staff\/cases$/)) return json(200, allCases());
  if ((x = is("GET", /^\/staff\/cases\/([^/]+)$/))) {
    const c: any = allCases().find((v) => v.case_id === x![1]);
    return c ? json(200, { ...c, resolution_note: c.note, timeline: timeline(c) }) : fail(404, "NOT_FOUND", "No such case.");
  }
  if ((x = is("POST", /^\/staff\/cases\/([^/]+)\/resolve$/))) return resolve(x[1]!, body, who);
  if (is("GET", /^\/staff\/alerts$/)) return json(200, alerts());
  if (is("GET", /^\/staff\/payments$/)) return json(200, fx.payments.filter((v) => v.status === (url.searchParams.get("status") || "HELD")));
  if (is("GET", /^\/staff\/analytics$/)) return json(200, analytics());

  // approvals
  if (is("GET", /^\/staff\/approvals$/)) return json(200, staff.approvals);
  if (is("POST", /^\/staff\/approvals$/)) {
    staff.approvals.unshift({ approval_id: `ap-${Date.now()}`, ...body, status: "PENDING", requested_by: who, created_at: new Date().toISOString() });
    keep(); return json(201, {});
  }
  if ((x = is("POST", /^\/staff\/approvals\/([^/]+)\/(approve|reject)$/))) {
    const a = staff.approvals.find((v) => v.approval_id === x![1]);
    if (!a) return fail(404, "NOT_FOUND", "No such request.");
    if (a.requested_by === who) return fail(403, "SAME_PERSON", "You can't approve your own request. Another officer has to.");
    Object.assign(a, { status: x[2] === "approve" ? "APPROVED" : "REJECTED", decided_by: who });
    keep(); return json(200, a);
  }

  // branch desk
  if (is("GET", /^\/staff\/customers$/)) {
    const q = (url.searchParams.get("query") || "").toLowerCase().replace(/\s/g, "");
    if (!q) return json(200, people().filter((c) => c.kyc_status === "PENDING").map(card));
    return json(200, people().filter((c) => [c.full_name, c.email, c.phone, c.cif_number, c.customer_id, ...c.accounts.map((a: any) => a.account_number)]
      .some((v) => String(v).toLowerCase().replace(/\s/g, "").includes(q))).map(card));
  }
  if ((x = is("GET", /^\/staff\/customers\/([^/]+)$/))) { const c = person(x[1]!); return c ? json(200, card(c)) : fail(404, "NOT_FOUND", "No such customer."); }
  if ((x = is("GET", /^\/staff\/customers\/([^/]+)\/accounts$/))) return json(200, person(x[1]!)?.accounts || []);
  if ((x = is("GET", /^\/staff\/customers\/([^/]+)\/kyc-documents$/))) return json(200, (person(x[1]!)?.docs || []).map(docOut));
  if (is("GET", /^\/staff\/kyc-queue$/)) {
    return json(200, staff.people.flatMap((c) => c.docs.filter((d: any) => d.status === "PENDING").map((d: any) => ({ ...docOut(d), customer_id: c.customer_id })))
      .sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at)));
  }
  if ((x = is("POST", /^\/staff\/kyc-documents\/([^/]+)\/(approve|reject)$/))) {
    const c = staff.people.find((v) => v.docs.some((d: any) => d.document_id === x![1]));
    if (!c) return fail(404, "NOT_FOUND", "No such document.");
    const d = c.docs.find((v: any) => v.document_id === x![1]);
    Object.assign(d, x[2] === "approve" ? { status: "APPROVED", decided_by: `staff:${who}` } : { status: "REJECTED", decided_by: `staff:${who}`, reject_reason: body?.reason });
    const done = c.docs.every((v: any) => v.status === "APPROVED");
    if (done) verify(c);
    keep(); return json(200, { kyc_verified: done });
  }
  if ((x = is("POST", /^\/staff\/kyc\/([^/]+)\/verify$/))) { const c = staff.people.find((v) => v.customer_id === x![1]); if (c) verify(c); keep(); return json(200, {}); }
  if (is("POST", /^\/staff\/cash-deposits$/)) return cashDeposit(body);
  if ((x = is("GET", /^\/staff\/accounts\/([^/]+)\/audit$/))) return json(200, { chain_valid: true, events: 14 });

  // system
  if (is("GET", /^\/staff\/ops\/dynastore$/)) return json(200, dynastore());
  if (is("POST", /^\/staff\/ops\/dynastore\/faults$/)) return setFaults(body);
  if ((x = is("GET", /^\/staff\/ops\/dynastore\/keys\/(.+)$/))) return readKey(decodeURI(x[1]!));
  if (is("GET", /^\/staff\/ops\/reconciliation$/)) return json(200, { balanced: true, entries_total: 0, ledger_mismatches: [], hold_mismatches: [] });
  if (is("GET", /^\/staff\/ops\/clock$/)) return json(200, { business_date: staff.businessDate });
  if (is("POST", /^\/staff\/ops\/eod\/(run|fast-forward)$/)) {
    const days = p.endsWith("fast-forward") ? Math.max(1, Math.min(400, Number(body?.days) || 1)) : 1;
    const d = new Date(staff.businessDate); d.setDate(d.getDate() + days); staff.businessDate = d.toISOString().slice(0, 10);
    keep();
    return json(200, { days_run: days, business_date: staff.businessDate, interest_posted_accounts: 2 * days, rd_installments_collected: Math.ceil(days / 30), deposits_matured: 0 });
  }
  if (is("GET", /^\/staff\/ops\/rate-limits$/)) return json(200, LIMITS);
  if (is("GET", /^\/staff\/ops\/risk-rules$/)) return json(200, RULES);
  if (is("GET", /^\/staff\/settings\/notifications$/)) return json(200, staff.notify);
  if (is("PATCH", /^\/staff\/settings\/notifications$/)) { Object.assign(staff.notify, body, { updated_by: `staff:${who}` }); keep(); return json(200, staff.notify); }
  if (is("POST", /^\/staff\/settings\/notifications\/resume-gmail$/)) { staff.notify.gmail_paused_until = null; keep(); return json(200, staff.notify); }
  return fail(404, "NOT_FOUND", `The demo has no answer for ${m} ${p}.`);
}

// ---------------------------------------------------------------- start

function card2() {
  const el = document.createElement("details");
  el.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:90;max-width:290px;font:500 13px/1.45 Figtree,system-ui,sans-serif;background:#121c4d;color:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(18,28,77,.35)";
  el.open = !sessionStorage.getItem("ub.session") && innerWidth >= 720;   // on a phone it would cover the form
  el.innerHTML = `<summary style="cursor:pointer;padding:9px 14px;font-weight:700;list-style:none">Demo data <span style="color:#ffd23f">· staff console</span></summary>
    <div style="padding:0 14px 12px;color:#c9cfe8">
      Sample data, kept in this browser. Nothing reaches a real bank.<br>
      <b style="color:#fff">Sign in:</b> any staff ID and password (you're an administrator).<br>
      <b style="color:#fff">Try:</b> hold a ₹20,000 payment in the customer app, then release it here from the fraud desk. Take a DynaStore node down on the System page.<br>
      <span style="display:flex;gap:14px;margin-top:8px">
        <a href="../#/home" style="color:#ffd23f;font-weight:700">Customer app</a>
        <button type="button" id="demo-reset" style="color:#ffd23f;font-weight:700;text-decoration:underline;background:none;border:0;padding:0;cursor:pointer">Start over</button>
      </span>
    </div>`;
  document.body.appendChild(el);
  el.querySelector("#demo-reset")!.addEventListener("click", startOver);
}

function install() {
  sync();
  if (!readStore()?.staff) keep();
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin !== location.origin || !url.pathname.includes("/api/")) return real(input, init);
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
    sync();
    return handle(req, url);
  };
  card2();
  // The console itself runs only once the stand-in API is in place.
  const app = document.createElement("script");
  app.src = "app.js";
  document.body.appendChild(app);
}
install();
