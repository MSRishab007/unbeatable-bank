import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Section } from "@/components/AppShell";
import { Card } from "@/components/ui/card";
import { STAFF_URL } from "@/lib/nav";

/**
 * Demo only: four payments to the sample payee that each end differently, so a visitor sees
 * the bank's checks without having to know which amounts the mock bank treats specially.
 */
const TRIES = [
  { amount: "500", title: "Pay ₹500", what: "Goes straight through, with the full-screen check." },
  { amount: "7000", title: "Pay ₹7,000", what: "The risk engine asks for a code. Use 654321." },
  { amount: "20000", title: "Pay ₹20,000", what: "Held for review. Release it from the staff console." },
  { amount: "60000", title: "Pay ₹60,000", what: "Declined: over the ₹50,000 limit for one payment." },
];

export function DemoTry() {
  return (
    <Section title="Try these" className="mt-7" action={<a href={STAFF_URL} className="text-sm font-semibold text-accent-text">Staff console</a>}>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line">
          {TRIES.map((t) => (
            <li key={t.amount}>
              <Link to={`/pay?to=500100020001&amount=${t.amount}&note=Demo&channel=TRANSFER`} className="press flex items-center gap-3 px-4 py-3.5 hover:bg-bg">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">{t.title} <span className="font-normal text-muted">to Ravi Kumar</span></p>
                  <p className="text-[13px] text-muted">{t.what}</p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <p className="mt-2 px-1 text-[13px] text-muted">Payment PIN 123456. Each receipt shows the risk score and the rules that fired.</p>
    </Section>
  );
}
