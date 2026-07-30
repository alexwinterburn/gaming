import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { DEFAULT_POLICIES, SUPPORTED_COUNTRIES, US_STATE_OVERRIDES } from "@/lib/compliance/rules";
import { formatMoney } from "@/lib/money";
import { getEnv } from "@/lib/env";
import { Alert, Badge, Card, DetailRow, SectionHeading, Table, Td, Th } from "@/components/ui";
import { JurisdictionEditor } from "@/components/admin/jurisdiction-editor";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requirePermission("settings.manage");
  const env = getEnv();

  const overrides = await prisma.jurisdictionRule.findMany({
    orderBy: [{ countryCode: "asc" }, { regionCode: "asc" }],
  });
  const overrideKeys = new Set(
    overrides.map((r) => `${r.countryCode}${r.regionCode ? `-${r.regionCode}` : ""}`),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Platform settings"
        description="Jurisdiction rules configured here override the shipped defaults without a code deploy. Every change is audited."
      />

      <Card className="p-5">
        <h2 className="text-base font-bold text-white">Runtime configuration</h2>
        <div className="mt-4 space-y-1">
          <DetailRow label="Environment">{env.NODE_ENV}</DetailRow>
          <DetailRow label="Payments provider">
            <Badge tone={env.PAYMENTS_PROVIDER === "mock" ? "prize" : "volt"}>
              {env.PAYMENTS_PROVIDER}
            </Badge>
          </DetailRow>
          <DetailRow label="Connector mode">
            <Badge tone={env.CONNECTOR_MODE === "mock" ? "prize" : "volt"}>
              {env.CONNECTOR_MODE}
            </Badge>
          </DetailRow>
          <DetailRow label="Email transport">{env.EMAIL_PROVIDER}</DetailRow>
          <DetailRow label="App URL">{env.NEXT_PUBLIC_APP_URL}</DetailRow>
        </div>

        {(env.PAYMENTS_PROVIDER === "mock" || env.CONNECTOR_MODE === "mock") && (
          <Alert tone="prize" title="Sandbox mode" className="mt-5">
            {env.PAYMENTS_PROVIDER === "mock" && "Payments run against an in-process mock — no real money moves. "}
            {env.CONNECTOR_MODE === "mock" && "Game connectors return deterministic synthetic match data."}
          </Alert>
        )}
      </Card>

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Jurisdiction rules</h2>
        <JurisdictionEditor />
      </section>

      {overrides.length > 0 && (
        <section>
          <h2 className="mb-4 text-lg font-bold text-white">Configured overrides</h2>
          <Card>
            <Table>
              <thead>
                <tr>
                  <Th>Market</Th>
                  <Th className="text-right">Min age</Th>
                  <Th>Access</Th>
                  <Th>Paid entry</Th>
                  <Th className="hidden text-right sm:table-cell">KYC threshold</Th>
                  <Th className="hidden text-right md:table-cell">Daily cap</Th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((rule) => (
                  <tr key={rule.id}>
                    <Td className="font-medium text-white">
                      {rule.countryCode}
                      {rule.regionCode ? `-${rule.regionCode}` : ""}
                    </Td>
                    <Td className="tnum text-right">{rule.minAge}+</Td>
                    <Td>
                      <Badge tone={rule.allowed ? "volt" : "danger"}>
                        {rule.allowed ? "Open" : "Closed"}
                      </Badge>
                    </Td>
                    <Td>
                      <Badge tone={rule.paidPlayAllowed ? "volt" : "muted"}>
                        {rule.paidPlayAllowed ? "Yes" : "Free only"}
                      </Badge>
                    </Td>
                    <Td className="tnum hidden text-right sm:table-cell">
                      {rule.kycRequiredForPlay ? "Upfront" : formatMoney(rule.kycThresholdCents)}
                    </Td>
                    <Td className="tnum hidden text-right md:table-cell">
                      {formatMoney(rule.maxDailyEntryCents)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Shipped defaults</h2>
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Market</Th>
                <Th className="text-right">Min age</Th>
                <Th>Paid entry</Th>
                <Th className="hidden text-right sm:table-cell">KYC threshold</Th>
                <Th className="text-right">Override</Th>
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
                    <Td>
                      <Badge tone={policy.paidPlayAllowed ? "volt" : "muted"}>
                        {policy.paidPlayAllowed ? "Yes" : "Free only"}
                      </Badge>
                    </Td>
                    <Td className="tnum hidden text-right sm:table-cell">
                      {policy.kycRequiredForPlay ? "Upfront" : formatMoney(policy.kycThresholdCents)}
                    </Td>
                    <Td className="text-right">
                      {overrideKeys.has(country.code) ? (
                        <Badge tone="surge">Overridden</Badge>
                      ) : (
                        <span className="text-muted-soft">default</span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="border-t border-white/[0.06] p-4 text-xs text-muted text-pretty">
            Sub-national overrides also ship as defaults: paid entry is disabled in{" "}
            {Object.entries(US_STATE_OVERRIDES)
              .filter(([, v]) => v.paidPlayAllowed === false)
              .map(([code]) => code)
              .join(", ")}{" "}
            (US) and Quebec (CA). Any market not listed is closed by default.
          </p>
        </Card>
      </section>
    </div>
  );
}
