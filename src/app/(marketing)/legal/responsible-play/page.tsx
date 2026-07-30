import type { Metadata } from "next";
import { Card, ButtonLink } from "@/components/ui";
import { LegalPage, LegalSection, LegalList } from "@/components/marketing/legal-page";

export const metadata: Metadata = {
  title: "Responsible play",
  description: "Limits, self-exclusion and support resources for playing within your means.",
};

const TOOLS = [
  {
    title: "Daily deposit limit",
    body: "Cap how much you can add to your wallet in a day. Increases take 24 hours to take effect; decreases apply immediately.",
  },
  {
    title: "Daily entry limit",
    body: "Cap how much you can commit to challenge entries in a day, independently of your balance.",
  },
  {
    title: "Session limit",
    body: "Set a reminder that interrupts you after a chosen amount of time in the app.",
  },
  {
    title: "Self-exclusion",
    body: "Close paid play for a period you choose. Self-exclusion cannot be reversed early, by you or by support.",
  },
];

const SIGNS = [
  "Playing to recover money you've lost, rather than because you want to play.",
  "Entering challenges you can't comfortably afford to lose.",
  "Hiding how much you're spending from people close to you.",
  "Feeling anxious, irritable or low when you can't play.",
  "Choosing to enter instead of meeting work, study or family commitments.",
];

export default function ResponsiblePlayPage() {
  return (
    <LegalPage
      title="Responsible play"
      version="1.0"
      updated="15 January 2026"
      summary="Podium should be something you do because competing is fun. If it stops being that, the tools below are in your account settings and take effect immediately."
    >
      <LegalSection n="1." title="Our commitments">
        <LegalList
          items={[
            "We show entry fees, prizes and the platform fee before you commit anything.",
            "We never extend credit, and you can never enter a challenge with money you don't have.",
            "We don't send promotional messages to anyone who has set a limit or self-excluded.",
            "We apply each market's minimum age and daily entry cap from your first session.",
            "We don't use urgency mechanics, loss-chasing prompts, or messaging designed to pull you back after a loss.",
          ]}
        />
      </LegalSection>

      <LegalSection n="2." title="Tools available to you">
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {TOOLS.map((tool) => (
            <Card key={tool.title} className="p-4">
              <h3 className="text-sm font-bold text-white">{tool.title}</h3>
              <p className="mt-1.5 text-sm text-muted text-pretty">{tool.body}</p>
            </Card>
          ))}
        </div>
        <div className="mt-5">
          <ButtonLink href="/app/profile" size="sm" variant="secondary">
            Open your limits
          </ButtonLink>
        </div>
      </LegalSection>

      <LegalSection n="3." title="Signs worth paying attention to">
        <LegalList items={SIGNS} />
        <p>
          If more than one of these sounds familiar, set a limit now rather than later. You can
          always raise it again after a cooling-off period, and nothing is lost by pausing.
        </p>
      </LegalSection>

      <LegalSection n="4." title="Where to get help">
        <p>
          Independent, free and confidential support is available in most markets. Your local
          national helpline is the right first call — search for &quot;gambling support helpline&quot;
          alongside your country name, or ask our support team and we will point you to the service
          operating in your jurisdiction.
        </p>
        <p>
          If you want us to close paid play on your account immediately while you sort things out,
          raise a support ticket and say so. We will action it the same day and confirm in writing.
        </p>
      </LegalSection>

      <LegalSection n="5." title="Protecting people under 18">
        <p>
          Paid entry is restricted to adults, with a higher minimum age in some regions. We verify
          age at sign-up and again at identity verification. If you share a device, use device-level
          parental controls and keep your credentials private. Report any suspected underage account
          to support and we will investigate immediately.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
