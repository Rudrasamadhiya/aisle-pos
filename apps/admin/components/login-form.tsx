"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, FlaskConical, KeyRound, ScanBarcode, User } from "lucide-react";
import { Button, Field, Input, Logo, EASE_OUT } from "@aisle/ui";
import { api, ApiError } from "@/lib/api";

export interface DemoAccount {
  code: string;
  name: string;
  role: string;
  password: string;
}

export function LoginForm({ demo }: { demo: DemoAccount[] | null }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { body: { identifier, password } });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in");
      setBusy(false);
    }
  }

  return (
    <main className="grain relative grid min-h-dvh place-items-center overflow-hidden px-4">
      {/* Ambient light: two slow emerald glows behind the card. */}
      <div aria-hidden className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-primary/10 blur-[120px]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -right-32 h-[460px] w-[460px] rounded-full bg-info/10 blur-[120px]" />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE_OUT } }}
        className="relative z-raised w-full max-w-[420px]"
      >
        <div className="mb-8 flex items-center justify-between">
          <Logo label="Aisle Command" sub="Store management" />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-ink-muted">
            <ScanBarcode className="h-3.5 w-3.5" aria-hidden /> Staff portal
          </span>
        </div>

        <form onSubmit={submit} className="card space-y-5 p-6 shadow-lift" noValidate>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Sign in to the store</h1>
            <p className="mt-1 text-sm text-ink-muted">Owners and managers see the whole store. Cashiers can add products for approval.</p>
          </div>

          <Field label="Employee code or email" required>
            {(id, describedBy) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                autoFocus
                autoComplete="username"
                placeholder="EMP-2001"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                leading={<User className="h-4 w-4" />}
              />
            )}
          </Field>
          <Field label="Password" required error={error}>
            {(id, describedBy) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="password"
                autoComplete="current-password"
                value={password}
                invalid={Boolean(error)}
                onChange={(e) => setPassword(e.target.value)}
                leading={<KeyRound className="h-4 w-4" />}
              />
            )}
          </Field>

          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!identifier || !password}>
            Sign in <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        </form>

        {demo && demo.length > 0 && (
          <section aria-labelledby="demo-heading" className="mt-5 rounded-xl border border-dashed border-border bg-surface/60 p-4">
            <h2 id="demo-heading" className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-ink-faint">
              <FlaskConical className="h-3.5 w-3.5" aria-hidden /> Demo accounts · development only
            </h2>
            <ul className="mt-3 grid gap-2">
              {demo.map((d) => (
                <li key={d.code}>
                  <button
                    type="button"
                    onClick={() => {
                      setIdentifier(d.code);
                      setPassword(d.password);
                      setError(null);
                    }}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border bg-raised px-3 py-2 text-left transition-colors hover:border-primary/50"
                  >
                    <span className="font-mono text-sm font-semibold text-ink">{d.code}</span>
                    <span className="flex-1 truncate text-sm text-ink-muted">{d.name}</span>
                    <span className="rounded-full bg-sunken px-2 py-0.5 text-[11px] capitalize text-ink-faint">{d.role}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-ink-faint">Click one to fill the form, then press Sign in. Hidden in production builds.</p>
          </section>
        )}
      </motion.div>
    </main>
  );
}
