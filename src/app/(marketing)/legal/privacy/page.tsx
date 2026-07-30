import type { Metadata } from "next";
import { LegalPage, LegalSection, LegalList } from "@/components/marketing/legal-page";
import { PRIVACY_VERSION, EVIDENCE_RETENTION_DAYS } from "@/lib/compliance/rules";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What data Podium collects, why, how long it's kept and what rights you have over it.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      version={PRIVACY_VERSION}
      updated="15 January 2026"
      summary="What we collect, why we collect it, how long we keep it, and what you can ask us to do with it."
    >
      <LegalSection n="1." title="What we collect">
        <p className="font-medium text-white">You give us</p>
        <LegalList
          items={[
            "Account details: email address, password (stored only as a bcrypt hash), display name.",
            "Eligibility details: date of birth, country and region of residence.",
            "Profile details you choose to add: avatar, bio, city, timezone.",
            "Identity verification documents, where your market or withdrawal threshold requires them.",
            "Payout destination details, held as a provider-issued token — we never store raw account or card numbers.",
            "Support correspondence and any evidence you upload to a dispute.",
          ]}
        />

        <p className="mt-5 font-medium text-white">We collect automatically</p>
        <LegalList
          items={[
            "Match history from linked game accounts: timestamps, modes, maps, and per-match performance statistics.",
            "Technical data: IP address, user agent, and a device fingerprint used for fraud detection.",
            "Usage data: challenges viewed and entered, wallet activity, session times.",
            "Consent records: what you accepted, which version, and when.",
          ]}
        />
      </LegalSection>

      <LegalSection n="2." title="Why we use it">
        <LegalList
          items={[
            "To provide the service: computing your Skill Rating, setting fair targets, grading challenges and paying prizes. (Performance of a contract.)",
            "To verify eligibility: age and jurisdiction checks at sign-up and before paid entry. (Legal obligation.)",
            "To detect fraud and abuse: duplicate accounts, collusion, implausible results, payment risk. (Legitimate interest, and legal obligation where AML rules apply.)",
            "To meet financial-crime obligations: identity verification, transaction monitoring, record keeping. (Legal obligation.)",
            "To support you: answering tickets and investigating disputes. (Performance of a contract.)",
            "To send marketing, only if you opt in — and you can withdraw that at any time. (Consent.)",
          ]}
        />
      </LegalSection>

      <LegalSection n="3." title="Game account data">
        <p>
          When you link a game account we request read-only access to match history through the
          publisher&apos;s authorisation flow. Access tokens are encrypted at rest. We do not obtain
          the ability to act on your game account, and we do not access friends lists, messages,
          purchases or anything beyond match results.
        </p>
        <p>
          Unlinking revokes our access immediately. Match records already used to compute your
          rating or settle a challenge are retained, because they underpin financial and dispute
          records we are required to keep.
        </p>
      </LegalSection>

      <LegalSection n="4." title="Who we share with">
        <LegalList
          items={[
            "Payment providers, to process deposits and payouts.",
            "Identity verification providers, where verification is required.",
            "Game publishers and licensed data partners, to verify match results.",
            "Infrastructure providers (hosting, database, email), under contract and bound to our instructions.",
            "Regulators, auditors and law enforcement, where we are legally required to disclose.",
          ]}
        />
        <p>We do not sell personal data, and we do not share it with advertising networks.</p>
      </LegalSection>

      <LegalSection n="5." title="How long we keep it">
        <LegalList
          items={[
            "Account and profile data: for as long as your account is open, then for the statutory retention period after closure.",
            "Financial records — ledger transactions, withdrawals, audit logs: retained for the period required by financial record-keeping rules in the relevant market. These are never deleted on request.",
            `Dispute and verification evidence: ${EVIDENCE_RETENTION_DAYS} days from upload, then automatically purged by a scheduled job.`,
            "Identity verification documents: retained for the period required by AML rules, then deleted.",
            "Sessions and device records: pruned automatically once expired.",
          ]}
        />
      </LegalSection>

      <LegalSection n="6." title="Your rights">
        <p>
          Depending on where you live you may have the right to access, correct, delete, port or
          restrict processing of your personal data, and to object to processing based on legitimate
          interests. Where processing is based on consent, you can withdraw it at any time.
        </p>
        <p>
          Some rights are limited by our legal obligations. In particular we cannot delete financial
          records or audit logs on request while retention requirements apply. Raise any request
          through support and we will respond within the statutory period.
        </p>
      </LegalSection>

      <LegalSection n="7." title="Security">
        <LegalList
          items={[
            "Passwords are hashed with bcrypt at a work factor of 12 and are never recoverable.",
            "Connector tokens and other stored secrets are encrypted at rest with AES-256-GCM.",
            "Sessions are held in HTTP-only, same-site cookies and can be revoked server-side; a password change revokes every session immediately.",
            "Administrative actions are permission-gated by role and written to an append-only audit log.",
            "Audit payloads are scrubbed of credential-shaped fields before storage.",
          ]}
        />
      </LegalSection>

      <LegalSection n="8." title="International transfers">
        <p>
          Where data is transferred outside your home jurisdiction, we rely on an appropriate
          transfer mechanism such as standard contractual clauses or an adequacy decision, and apply
          the same protections described here.
        </p>
      </LegalSection>

      <LegalSection n="9." title="Contact">
        <p>
          For any privacy request, or to reach our data protection contact, raise a support ticket
          and mark it as a privacy request. We will acknowledge within 72 hours.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
