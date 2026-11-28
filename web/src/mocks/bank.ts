// The demo bank's shared state, used by the customer app's mock (install.ts) and the staff
// console's mock (staff.ts). Both run only in demo mode; neither is in the production build.
import * as fx from "./fixtures";
import type { Payment } from "@/lib/types";

export const payByMobile = { enabled: false, mobile: "+919876543210", receiving_account_id: null as string | null };

// ---- the demo remembers itself
// The bank's state is kept in this browser (localStorage), so payments survive a reload. The
// staff console's demo (classic/demo-staff.js) reads and writes the same record: a payment held
// here appears on its fraud desk, and releasing it there completes it here. Each write bumps
// `rev`; every request first picks up a newer copy if the other page wrote one.
export const DEMO_STORE = "ub-demo-bank-v1";
let rev = 0;
const lists = () => ({ accounts: fx.accounts, payments: fx.payments, entries: fx.entries, beneficiaries: fx.beneficiaries,
  inbox: fx.inbox, deposits: fx.deposits, kyc: fx.kyc.types, sessions: fx.security.sessions }) as Record<string, unknown[]>;
export function readStore(): Record<string, any> | null {
  try { const raw = localStorage.getItem(DEMO_STORE); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
/** Picks up a newer copy, if the other page wrote one; starts the record on the first visit. */
export function load() {
  const s = readStore();
  if (!s) { save(); return; }
  if (!(s.rev > rev)) return;
  for (const [k, list] of Object.entries(lists())) if (Array.isArray(s[k])) list.splice(0, list.length, ...s[k]);
  if (s.payByMobile) Object.assign(payByMobile, s.payByMobile);
  rev = s.rev;
}
/** Writes the bank back; `extra` adds the staff console's own records (cases, approvals, faults). */
export function save(extra: Record<string, unknown> = {}) {
  const s = readStore() || {};
  rev = Math.max(rev, s.rev || 0) + 1;
  try { localStorage.setItem(DEMO_STORE, JSON.stringify({ ...s, ...lists(), payByMobile, ...extra, rev })); } catch { /* private window: the demo still works, it just forgets */ }
}

// ---- money moving in the demo
export const acct = (id?: string | null) => fx.accounts.find((v) => v.account_id === id);
function entry(pay: Payment) {
  const a = acct(pay.from_account_id);
  fx.entries.unshift({ entry_id: `e${Date.now()}`, created_at: new Date().toISOString(), description: [pay.to_display_name, pay.note].filter(Boolean).join(", "),
    txn_type: "TRANSFER_OUT", amount: -pay.amount, balance_after: a?.ledger_balance ?? 0, account_id: pay.from_account_id } as any);
}
/** The money leaves: available and ledger both drop (a held payment's available dropped already). */
export function complete(pay: Payment, wasHeld = false) {
  const a = acct(pay.from_account_id);
  if (a) { if (!wasHeld) a.available_balance! -= pay.amount; a.ledger_balance! -= pay.amount; }
  entry(pay);
}

/** Forgets everything the visitor did: back to the sample data. */
export function startOver() {
  try { localStorage.removeItem(DEMO_STORE); } catch { /* nothing stored */ }
  location.reload();
}
