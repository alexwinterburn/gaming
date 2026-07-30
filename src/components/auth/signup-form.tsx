"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Alert, Badge, Button, Checkbox, Input, Progress, Select } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { checkPasswordStrength } from "@/lib/auth/password";
import { SUPPORTED_COUNTRIES, regionsFor, resolveDefaultPolicy, ageFrom } from "@/lib/compliance/rules";
import { cn } from "@/lib/utils";

/**
 * Sign-up with the compliance gates inline.
 *
 * The age and jurisdiction checks are evaluated client-side purely so the user
 * gets an answer immediately — the server runs the identical checks against the
 * same rule module before anything is written.
 */

type Step = "account" | "eligibility" | "consent";

const STEPS: { key: Step; label: string }[] = [
  { key: "account", label: "Account" },
  { key: "eligibility", label: "Eligibility" },
  { key: "consent", label: "Confirm" },
];

export function SignUpForm({
  referralCode,
  next,
}: {
  referralCode?: string;
  next?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("account");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [form, setForm] = useState({
    email: "",
    password: "",
    displayName: "",
    dateOfBirth: "",
    countryCode: "",
    regionCode: "",
    acceptTerms: false,
    confirmAge: false,
    marketingOptIn: false,
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const strength = useMemo(
    () => (form.password ? checkPasswordStrength(form.password) : null),
    [form.password],
  );

  const regions = form.countryCode ? regionsFor(form.countryCode) : [];

  /** Live preview of what this market allows, shown before they commit. */
  const policy = useMemo(() => {
    if (!form.countryCode) return null;
    return resolveDefaultPolicy(form.countryCode, form.regionCode || null);
  }, [form.countryCode, form.regionCode]);

  const age = useMemo(() => {
    if (!form.dateOfBirth) return null;
    const d = new Date(form.dateOfBirth);
    return Number.isNaN(d.getTime()) ? null : ageFrom(d);
  }, [form.dateOfBirth]);

  const ageOk = policy && age !== null ? age >= policy.minAge : null;
  const marketOpen = policy?.allowed ?? null;
  const regionRequired = regions.length > 0;

  const canContinue = {
    account:
      /.+@.+\..+/.test(form.email) &&
      form.displayName.length >= 3 &&
      Boolean(strength?.ok),
    eligibility:
      Boolean(form.countryCode) &&
      (!regionRequired || Boolean(form.regionCode)) &&
      Boolean(form.dateOfBirth) &&
      ageOk === true &&
      marketOpen === true,
    consent: form.acceptTerms && form.confirmAge,
  }[step];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (step !== "consent") {
      setStep(step === "account" ? "eligibility" : "consent");
      return;
    }

    setPending(true);
    setError(null);
    setFieldErrors({});

    try {
      await api.post("/api/auth/signup", {
        ...form,
        regionCode: form.regionCode || undefined,
        referralCode: referralCode || undefined,
      });
      router.push(next || "/app/link-games");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        // Send them back to the step that owns the failing field.
        const keys = Object.keys(err.fieldErrors);
        if (keys.some((k) => ["email", "password", "displayName"].includes(k))) setStep("account");
        else if (keys.some((k) => ["countryCode", "dateOfBirth", "regionCode"].includes(k)))
          setStep("eligibility");
      }
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="surface-raised p-6 sm:p-8">
      <div className="mb-6">
        <div className="flex items-center justify-between text-2xs uppercase tracking-wider">
          {STEPS.map((s, i) => (
            <span
              key={s.key}
              className={cn(
                "font-semibold",
                i <= stepIndex ? "text-volt-300" : "text-muted-soft",
              )}
            >
              {s.label}
            </span>
          ))}
        </div>
        <Progress value={(stepIndex + 1) / STEPS.length} className="mt-2" />
      </div>

      <h1 className="text-2xl font-bold tracking-tight text-white">
        {step === "account" && "Create your account"}
        {step === "eligibility" && "Where do you play?"}
        {step === "consent" && "Almost there"}
      </h1>
      <p className="mt-1.5 text-sm text-muted">
        {step === "account" && "Free to join. Free to link. No subscription."}
        {step === "eligibility" && "We check age and market rules before creating your account."}
        {step === "consent" && "Confirm and you're in."}
      </p>

      <form onSubmit={submit} className="mt-6 space-y-4">
        {step === "account" && (
          <>
            <Input
              name="email"
              type="email"
              label="Email"
              autoComplete="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              error={fieldErrors.email}
              required
            />
            <Input
              name="displayName"
              label="Display name"
              autoComplete="nickname"
              placeholder="How you'll appear on leaderboards"
              value={form.displayName}
              onChange={(e) => set("displayName", e.target.value)}
              error={fieldErrors.displayName}
              required
            />
            <div>
              <Input
                name="password"
                type="password"
                label="Password"
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
                error={fieldErrors.password}
                required
              />
              {form.password && strength && (
                <div className="mt-2">
                  <Progress
                    value={(strength.score + 1) / 5}
                    tone={strength.score >= 3 ? "volt" : strength.score >= 2 ? "prize" : "danger"}
                  />
                  {strength.issues.length > 0 && (
                    <p className="mt-1.5 text-xs text-muted">{strength.issues[0]}</p>
                  )}
                </div>
              )}
            </div>

            <div className="pt-2">
              <p className="label mb-2">Or continue with</p>
              <div className="grid grid-cols-3 gap-2">
                {["Google", "Discord", "Apple"].map((provider) => (
                  <button
                    key={provider}
                    type="button"
                    disabled
                    title="Social sign-in is not enabled in this build"
                    className="rounded-xl border border-white/[0.07] bg-white/[0.02] py-2.5 text-xs font-medium text-muted-soft"
                  >
                    {provider}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-2xs text-muted-soft">
                Social sign-in requires provider credentials and is disabled in this build.
              </p>
            </div>
          </>
        )}

        {step === "eligibility" && (
          <>
            <Select
              name="countryCode"
              label="Country of residence"
              value={form.countryCode}
              onChange={(e) => {
                set("countryCode", e.target.value);
                set("regionCode", "");
              }}
              error={fieldErrors.countryCode}
              required
            >
              <option value="">Select your country</option>
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.name}
                </option>
              ))}
            </Select>

            {regionRequired && (
              <Select
                name="regionCode"
                label={form.countryCode === "US" ? "State" : "Province"}
                value={form.regionCode}
                onChange={(e) => set("regionCode", e.target.value)}
                error={fieldErrors.regionCode}
                required
              >
                <option value="">Select</option>
                {regions.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}

            <Input
              name="dateOfBirth"
              type="date"
              label="Date of birth"
              value={form.dateOfBirth}
              onChange={(e) => set("dateOfBirth", e.target.value)}
              error={fieldErrors.dateOfBirth}
              max={new Date().toISOString().slice(0, 10)}
              required
            />

            {policy && (
              <div className="space-y-2">
                {marketOpen === false ? (
                  <Alert tone="danger" title="Not available here yet">
                    {policy.note ?? "Podium isn't open in your market. We'll email you when it is."}
                  </Alert>
                ) : (
                  <>
                    {age !== null && ageOk === false && (
                      <Alert tone="danger" title={`Minimum age is ${policy.minAge}`}>
                        Your market requires you to be at least {policy.minAge} to enter paid
                        challenges.
                      </Alert>
                    )}
                    {ageOk && (
                      <Alert tone="volt" title="You're eligible">
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge tone="volt">{policy.minAge}+ verified</Badge>
                          <Badge tone={policy.paidPlayAllowed ? "volt" : "prize"}>
                            {policy.paidPlayAllowed ? "Paid challenges available" : "Free play only"}
                          </Badge>
                          {policy.kycRequiredForPlay && <Badge tone="prize">ID check required</Badge>}
                        </div>
                        {!policy.paidPlayAllowed && policy.note && (
                          <p className="mt-2 text-xs">{policy.note}</p>
                        )}
                      </Alert>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {step === "consent" && (
          <>
            <Checkbox
              name="confirmAge"
              checked={form.confirmAge}
              onChange={(e) => set("confirmAge", e.target.checked)}
              label={`I confirm I am at least ${policy?.minAge ?? 18} years old`}
              description="We record this confirmation with a timestamp."
              required
            />
            <Checkbox
              name="acceptTerms"
              checked={form.acceptTerms}
              onChange={(e) => set("acceptTerms", e.target.checked)}
              label={
                <>
                  I accept the{" "}
                  <Link href="/legal/terms" target="_blank" className="text-volt-300 underline underline-offset-2">
                    terms of service
                  </Link>{" "}
                  and{" "}
                  <Link href="/legal/privacy" target="_blank" className="text-volt-300 underline underline-offset-2">
                    privacy policy
                  </Link>
                </>
              }
              required
            />
            <Checkbox
              name="marketingOptIn"
              checked={form.marketingOptIn}
              onChange={(e) => set("marketingOptIn", e.target.checked)}
              label="Send me new challenges and title launches"
              description="Optional. Unsubscribe any time; never sent if you set a play limit."
            />

            {referralCode && (
              <Alert tone="surge" title="Referral applied">
                Code <span className="font-mono font-bold">{referralCode}</span> is attached to your
                account.
              </Alert>
            )}
          </>
        )}

        {error && (
          <Alert tone="danger" title="Couldn't create your account">
            {error}
          </Alert>
        )}

        <div className="flex gap-3 pt-2">
          {step !== "account" && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep(step === "consent" ? "eligibility" : "account")}
            >
              Back
            </Button>
          )}
          <Button type="submit" loading={pending} disabled={!canContinue} fullWidth size="lg">
            {step === "consent" ? "Create account" : "Continue"}
          </Button>
        </div>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-volt-300 hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}
