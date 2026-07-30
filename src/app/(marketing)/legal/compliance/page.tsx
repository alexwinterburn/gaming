import type { Metadata } from "next";
import { Badge, Card, Table, Td, Th } from "@/components/ui";
import { LegalPage, LegalSection, LegalList } from "@/components/marketing/legal-page";
import { DEFAULT_POLICIES, SUPPORTED_COUNTRIES, US_STATE_OVERRIDES } from "@/lib/compliance/rules";
import { formatMoney } from "@/lib/money";

export const metadata: Metadata = {
  title: "Compliance",
  description:
    "How Podium handles age verification, jurisdiction rules, KYC/AML, auditability and dispute retention.",
};

export default function CompliancePage() {
  const restrictedStates = Object.entries(US_STATE_OVERRIDES).filter(
    ([, v]) => v.paidPlayAllowed === false,
  );

  return (
    <LegalPage
      title="Compliance"
      version="1.0"
      updated="15 January 2026"
      summary="Podium is a skill-based product, but it moves real money — so it is built to be examined. This page sets out the controls, where they sit in the system, and which markets are open."
    >
      <LegalSection n="1." title="Why we describe this as skill-based">
        <p>
          Whether you win a Podium challenge is determined by your measured performance in a match,
          verified against publisher data, against a target derived from your own history. There is
          no wager on an uncertain event, no house edge on the outcome, and no chance element in
          grading. Two players entering the same challenge chase different numbers calculated from
          their own play.
        </p>
        <p>
          That characterisation does not exempt us from regulation, and we do not treat it as if it
          does. Every control below exists so a regulator, an auditor or counsel can be shown exactly
          which rule applied to which player, and when.
        </p>
      </LegalSection>

      <LegalSection n="2." title="Age and jurisdiction gating">
        <p>
          Age and market checks run before an account is created — not after. If we cannot serve
          someone, we do not collect their personal data and then tell them so.
        </p>
        <LegalList
          items={[
            "Date of birth is captured at sign-up and checked against the minimum age for the declared market.",
            "Country and region are captured at sign-up, and the market's rule set applies from the first session.",
            "Markets not explicitly opened are closed by default — the fallback policy denies access rather than allowing it.",
            "Paid entry is a separate switch from access: markets pending review keep free play and lose the deposit facility.",
            "Every rule is configurable per market from the admin console without a code deploy, so counsel can change posture directly.",
          ]}
        />
      </LegalSection>

      <LegalSection n="3." title="Open markets">
        <Card className="mt-4">
          <Table>
            <thead>
              <tr>
                <Th>Market</Th>
                <Th className="text-right">Min age</Th>
                <Th className="text-right">Paid entry</Th>
                <Th className="hidden text-right sm:table-cell">KYC threshold</Th>
                <Th className="hidden text-right sm:table-cell">Daily entry cap</Th>
              </tr>
            </thead>
            <tbody>
              {SUPPORTED_COUNTRIES.map((country) => {
                const policy = DEFAULT_POLICIES[country.code];
                if (!policy) return null;
                return (
                  <tr key={country.code}>
                    <Td className="font-medium text-white">
                      <span className="mr-2">{country.flag}</span>
                      {country.name}
                    </Td>
                    <Td className="tnum text-right">{policy.minAge}+</Td>
                    <Td className="text-right">
                      {policy.paidPlayAllowed ? (
                        <Badge tone="volt">Yes</Badge>
                      ) : (
                        <Badge tone="muted">Free only</Badge>
                      )}
                    </Td>
                    <Td className="tnum hidden text-right sm:table-cell">
                      {policy.kycRequiredForPlay ? "Upfront" : formatMoney(policy.kycThresholdCents)}
                    </Td>
                    <Td className="tnum hidden text-right sm:table-cell">
                      {formatMoney(policy.maxDailyEntryCents)}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
        <p className="mt-4 text-xs text-muted">
          Sub-national overrides apply. Paid entry is currently disabled pending review in{" "}
          {restrictedStates.map(([code]) => code).join(", ")} (US) and Quebec (CA). Any market not
          listed is closed.
        </p>
      </LegalSection>

      <LegalSection n="4." title="Identity verification and AML">
        <LegalList
          items={[
            "Identity verification is required upfront in markets that mandate it, and elsewhere once cumulative withdrawals cross the market threshold.",
            "Verification providers are integrated behind an abstraction, so a market can use a different provider without touching product code.",
            "Withdrawals run a full check set — account age, email verification, KYC status, wallet status, open risk cases, outstanding match verifications — and every check result is stored on the request itself.",
            "A failed check routes the request to a human reviewer rather than silently rejecting it, and the player is told which check is blocking them.",
            "Transaction monitoring flags rapid deposit-to-withdrawal turnaround, shared payment instruments and repeated payment failures.",
          ]}
        />
      </LegalSection>

      <LegalSection n="5." title="Fair play and result integrity">
        <LegalList
          items={[
            "Results are verified against publisher data. Player-supplied evidence never auto-approves a payout.",
            "Deterministic checks cover account linkage, timing windows, stat reconciliation, plausibility against the player's own history, and match uniqueness.",
            "A risk engine scores duplicate accounts, device and payment-instrument sharing, IP anomalies, implausible performance, anti-cheat signals, collusion patterns and sandbagging.",
            "Anything that fails a hard check, or comes from an untrusted source, goes to manual review with the discrepancies pre-computed.",
            "Confirmed abuse restricts the account and freezes the wallet pending investigation.",
          ]}
        />
      </LegalSection>

      <LegalSection n="6." title="Auditability">
        <LegalList
          items={[
            "Every staff action that changes a user's status, balance, verification outcome or payout writes an append-only audit record with actor, before/after state and a mandatory reason.",
            "Audit payloads are automatically scrubbed of credential-shaped fields before storage.",
            "Money movements are double-entry: each transaction's entries sum to zero, and posting is idempotent so a retry can never double-pay.",
            "A scheduled reconciliation job re-derives every balance from raw ledger entries and raises an alert on any drift.",
            "Manual balance adjustments require a substantive written reason and are among the most tightly permissioned actions in the system.",
          ]}
        />
      </LegalSection>

      <LegalSection n="7." title="Evidence and dispute retention">
        <p>
          Verification evidence is retained for the dispute window and then purged automatically by a
          scheduled job — retention is enforced by the system rather than left to operational
          discipline. Financial records and audit logs are retained for the period required in the
          relevant market and are never deleted on request.
        </p>
      </LegalSection>

      <LegalSection n="8." title="Regulatory contact">
        <p>
          Regulators and law enforcement should contact us through the support channel, marking the
          request as a regulatory enquiry. We maintain the records described above and can produce a
          per-user history of decisions, checks and money movements on request.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
