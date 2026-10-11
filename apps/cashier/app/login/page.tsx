import { DEMO_STAFF } from "@aisle/db/demo-accounts";
import { LoginForm, type DemoAccount } from "@/components/login-form";

export const metadata = { title: "Sign in" };

/**
 * Server wrapper: decides whether the demo-account shortcuts are shown.
 * They are only ever sent to the browser in development; a production build
 * renders the plain sign-in form.
 */
export default function LoginPage() {
  const demo: DemoAccount[] | null =
    process.env.NODE_ENV === "production"
      ? null
      : DEMO_STAFF.filter((s) => s.roles.some((r) => r === "cashier" || r === "manager" || r === "owner")).map((s) => ({
          code: s.code,
          name: s.name,
          role: s.roles[0],
          password: s.password,
        }));
  return <LoginForm demo={demo} />;
}
