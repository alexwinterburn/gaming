import type { Metadata } from "next";
import { LegalPage, LegalSection, LegalList } from "@/components/marketing/legal-page";
import { TERMS_VERSION } from "@/lib/compliance/rules";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The rules that govern your use of Podium, entries, prizes and payouts.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      version={TERMS_VERSION}
      updated="15 January 2026"
      summary="These terms govern your account, your challenge entries and how prizes are awarded and paid. Accepting them is required to create an account."
    >
      <LegalSection n="1." title="What Podium is">
        <p>
          Podium operates skill-based competitions. You enter a challenge, play a match in a
          supported title, and we determine the outcome by measuring your performance against a
          target derived from your own verified match history. Outcomes are determined by measured
          performance, not by chance.
        </p>
        <p>
          Podium is not a game publisher and is not affiliated with, endorsed by or sponsored by any
          publisher whose titles we support. All game names and trademarks belong to their
          respective owners.
        </p>
      </LegalSection>

      <LegalSection n="2." title="Eligibility">
        <LegalList
          items={[
            "You must be at least 18 years old, or the higher minimum age applicable in your market (19 or 21 in some regions).",
            "You must be resident in a market where we offer the service, and provide accurate country and region information.",
            "You must not be subject to sanctions, or appear on any applicable prohibited-persons list.",
            "You may hold exactly one Podium account. Operating multiple accounts is grounds for closure and forfeiture of balances derived from that conduct.",
            "Where your market requires it, or where your cumulative withdrawals exceed the applicable threshold, you must complete identity verification before funds are released.",
          ]}
        />
        <p>
          Paid entry is not available in every market. Where it is unavailable, free challenges
          remain accessible and no deposit facility is offered.
        </p>
      </LegalSection>

      <LegalSection n="3." title="Linking game accounts">
        <p>
          To compete you must link at least one supported game account. We request read-only access
          to match history through the publisher&apos;s own authorisation flow. We do not obtain,
          and will not request, the ability to play, transact or alter settings on your game
          account. You may revoke access at any time from your profile.
        </p>
        <p>
          A game account may be linked to exactly one Podium account. Attempting to link a game
          account already claimed by another user will be refused.
        </p>
      </LegalSection>

      <LegalSection n="4." title="Entries, holds and refunds">
        <LegalList
          items={[
            "Entering a paid challenge places a hold on your entry fee, moving it from your available balance to your reserved balance. The funds remain yours.",
            "You may withdraw from a challenge at any point before it locks, and the full entry fee is returned to your available balance with no deduction.",
            "At settlement, held entry fees are captured. The platform fee disclosed on the challenge is deducted from the entry pool at that point.",
            "If a challenge is cancelled or cannot be settled, every outstanding entry fee is refunded in full.",
            "Your performance target is fixed at the moment you enter and will not change while the challenge is live.",
          ]}
        />
      </LegalSection>

      <LegalSection n="5." title="Verification of results">
        <p>
          We verify results against data obtained from the publisher or a licensed data partner.
          Player-supplied evidence, such as screenshots or clips, may support a review but is never
          sufficient on its own to award a prize.
        </p>
        <p>
          We may decline to award a prize where a result cannot be independently verified, where a
          match falls outside the challenge window, where a match was played in a mode or lobby we
          cannot verify, or where submitted figures do not reconcile with publisher data. Where we
          decline, we will tell you the specific reason.
        </p>
      </LegalSection>

      <LegalSection n="6." title="Prohibited conduct">
        <LegalList
          items={[
            "Using cheats, exploits, scripts, macros, modified clients or any tool that alters reported performance.",
            "Colluding with other players, including arranging match outcomes or trading results between accounts.",
            "Deliberately suppressing performance to lower your benchmark before entering a challenge.",
            "Operating multiple accounts, or entering on behalf of another person.",
            "Submitting a match that has already been used to settle another entry.",
            "Providing false identity, age, residency or payment information.",
          ]}
        />
        <p>
          Where we confirm any of the above, we may void affected entries, restrict or close the
          account, withhold amounts derived from the conduct, and where required report the matter
          to the relevant authority.
        </p>
      </LegalSection>

      <LegalSection n="7." title="Wallet and payouts">
        <p>
          Your wallet balance is a record of amounts we hold for you. It is not a deposit account,
          bears no interest, and confers no rights against any third party. Balances are maintained
          in an internal double-entry ledger.
        </p>
        <p>
          Withdrawals are subject to the compliance checks described in your account and on our{" "}
          <span className="text-white">Wallet &amp; fees</span> page. We may pause a withdrawal
          pending identity verification, resolution of an open risk case, or completion of an
          outstanding match verification. Where a payout fails at the provider, the full amount is
          returned to your available balance.
        </p>
      </LegalSection>

      <LegalSection n="8." title="Account status and closure">
        <p>
          We may set your account to restricted or suspended where we have reasonable grounds to
          investigate activity, where a legal or regulatory obligation requires it, or where you
          breach these terms. We will tell you the status and the reason, and restore access when
          the matter is resolved.
        </p>
        <p>
          You may close your account at any time. We will return any withdrawable balance subject to
          the same compliance checks. Records we are required to retain — transaction history, audit
          logs and dispute evidence — are kept for the applicable retention period after closure.
        </p>
      </LegalSection>

      <LegalSection n="9." title="Disputes">
        <p>
          If you disagree with a settlement or verification decision, raise a support ticket within
          30 days. We retain match data and evidence for the dispute window and will provide the
          reasoning behind the decision. Escalation routes available in your market are set out in
          our support responses.
        </p>
      </LegalSection>

      <LegalSection n="10." title="Changes to these terms">
        <p>
          We will notify you in-app and by email before material changes take effect, and you will
          be asked to accept the new version. Each acceptance is recorded with its version and
          timestamp. Continued use after the effective date constitutes acceptance.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
