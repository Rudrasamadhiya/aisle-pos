import { DEMO_STAFF } from "@aisle/db/demo-accounts";
import { ROLE_LABELS } from "@aisle/core";
import { LoginForm, type DemoAccount } from "@/components/login-form";

export const metadata = { title: "Sign in" };

/** Demo shortcuts are only sent to the browser in development builds. */
export default function LoginPage() {
  const demo: DemoAccount[] | null =
    process.env.NODE_ENV === "production"
      ? null
      : DEMO_STAFF.map((s) => ({ code: s.code, name: s.name, role: ROLE_LABELS[s.roles[0]], password: s.password }));
  return <LoginForm demo={demo} />;
}
