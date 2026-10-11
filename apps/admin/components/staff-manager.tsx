"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { motion } from "framer-motion";
import { Copy, KeyRound, Lock, MonitorSmartphone, Power, ShieldCheck, UserPlus } from "lucide-react";
import { Badge, Button, Card, Dialog, Field, Input, Skeleton, Tooltip, cn, fadeUp, rupees, stagger, timeAgo, toast } from "@aisle/ui";
import { ROLE_LABELS, type StaffRole } from "@aisle/core/client";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";

interface StaffRow {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  employeeCode: string;
  roles: StaffRole[];
  isActive: boolean;
  lastLoginAt: string | null;
  hasPin: boolean;
  lockedUntil: string | null;
  onTillNow: { registerCode: string; since: string } | null;
  today: { bills: number; sales: number };
}

const ROLE_TONE: Record<StaffRole, "accent" | "primary" | "info" | "neutral" | "warning"> = { owner: "accent", admin: "accent", manager: "primary", cashier: "info", stock_clerk: "neutral", auditor: "warning" };

export function StaffManager() {
  const { data, mutate, isLoading } = useSWR<{ staff: StaffRow[]; assignable: StaffRole[]; meId: string }>("/api/staff", swrFetcher, { refreshInterval: 30_000 });
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<StaffRow | null>(null);
  const [created, setCreated] = useState<{ code: string; name: string } | null>(null);

  const assignable = data?.assignable ?? [];
  const canManage = (r: StaffRow) => r._id !== data?.meId && r.roles.every((role) => assignable.includes(role));

  async function patch(r: StaffRow, body: Record<string, unknown>, msg: string) {
    try {
      await api(`/api/staff/${r._id}`, { method: "PATCH", body });
      toast.success(msg);
      void mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Update failed");
    }
  }

  const active = data?.staff.filter((s) => s.isActive) ?? [];
  const onTill = active.filter((s) => s.onTillNow);

  return (
    <div>
      <PageHeader
        eyebrow="People"
        title="Staff"
        description={assignable.includes("manager") ? "You can add managers, cashiers, stock clerks and auditors." : "You can add and disable cashiers and stock clerks. Ask the owner to add managers."}
        actions={assignable.length > 0 ? <Button onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" aria-hidden /> Add staff</Button> : null}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-5"><p className="text-sm text-ink-muted">Active staff</p><p className="mt-1 font-display text-3xl font-semibold">{active.length}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">On a till right now</p><p className="mt-1 font-display text-3xl font-semibold">{onTill.length}</p><p className="mt-1 text-xs text-ink-faint">{onTill.map((s) => `${s.name.split(" ")[0]} (${s.onTillNow!.registerCode})`).join(", ") || "Nobody"}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Rung up today</p><p className="mt-1 font-display text-3xl font-semibold">{rupees(active.reduce((s, x) => s + x.today.sales, 0), { whole: true })}</p></Card>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-ink-faint">
                <th className="px-5 py-3 font-medium">Person</th>
                <th className="px-3 py-3 font-medium">Role</th>
                <th className="px-3 py-3 font-medium">Now</th>
                <th className="px-3 py-3 text-right font-medium">Today</th>
                <th className="px-3 py-3 font-medium">Last sign-in</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <motion.tbody variants={stagger(0.03)} initial="hidden" animate="show">
              {isLoading && <tr><td colSpan={6} className="p-5"><Skeleton className="h-40" /></td></tr>}
              {data?.staff.map((s) => (
                <motion.tr key={s._id} variants={fadeUp} className={cn("border-b border-border/60 last:border-0", !s.isActive && "opacity-50")}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 place-items-center rounded-full bg-raised font-display text-sm font-semibold">{s.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
                      <div>
                        <p className="font-medium">{s.name} {s._id === data.meId && <span className="text-xs text-ink-faint">(you)</span>}</p>
                        <p className="text-xs text-ink-faint"><span className="font-mono">{s.employeeCode}</span> · {s.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {s.roles.map((r) => <Badge key={r} tone={ROLE_TONE[r]}>{ROLE_LABELS[r]}</Badge>)}
                      {s.hasPin && <Tooltip content="Has a supervisor PIN for approvals"><span><Badge><ShieldCheck className="h-3 w-3" aria-hidden /> PIN</Badge></span></Tooltip>}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    {!s.isActive ? <Badge tone="neutral">Disabled</Badge> : s.lockedUntil ? <Badge tone="danger"><Lock className="h-3 w-3" aria-hidden /> Locked</Badge> : s.onTillNow ? <Badge tone="success" dot><MonitorSmartphone className="h-3 w-3" aria-hidden /> {s.onTillNow.registerCode} · {timeAgo(s.onTillNow.since).replace(" ago", "")}</Badge> : <span className="text-xs text-ink-faint">Off till</span>}
                  </td>
                  <td className="px-3 py-3 text-right font-mono">{s.today.bills > 0 ? <>{rupees(s.today.sales, { whole: true })}<span className="block text-[11px] text-ink-faint">{s.today.bills} bills</span></> : <span className="text-ink-faint">—</span>}</td>
                  <td className="px-3 py-3 text-xs text-ink-muted">{s.lastLoginAt ? timeAgo(s.lastLoginAt) : "Never"}</td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      {canManage(s) ? (
                        <>
                          {s.lockedUntil && <Button size="sm" variant="ghost" onClick={() => patch(s, { unlock: true }, `${s.name} unlocked`)}><Lock className="h-4 w-4" aria-hidden /> Unlock</Button>}
                          <Button size="sm" variant="ghost" onClick={() => setResetFor(s)}><KeyRound className="h-4 w-4" aria-hidden /> Reset</Button>
                          <Button size="sm" variant={s.isActive ? "ghost" : "secondary"} onClick={() => patch(s, { isActive: !s.isActive }, s.isActive ? `${s.name} disabled and signed out everywhere` : `${s.name} re-enabled`)}>
                            <Power className="h-4 w-4" aria-hidden /> {s.isActive ? "Disable" : "Enable"}
                          </Button>
                        </>
                      ) : (
                        <span className="text-xs text-ink-faint">{s._id === data.meId ? "" : "Owner only"}</span>
                      )}
                    </div>
                  </td>
                </motion.tr>
              ))}
            </motion.tbody>
          </table>
        </div>
      </Card>

      <AddStaffDialog open={adding} roles={assignable} onClose={() => setAdding(false)} onCreated={(code, name) => { setAdding(false); setCreated({ code, name }); void mutate(); }} />
      <ResetDialog row={resetFor} onClose={() => setResetFor(null)} onDone={() => { setResetFor(null); void mutate(); }} />

      <Dialog open={Boolean(created)} onOpenChange={() => setCreated(null)} title="Staff member added" size="sm" footer={<Button onClick={() => setCreated(null)}>Done</Button>}>
        {created && (
          <div className="space-y-3 text-sm">
            <p>{created.name} can sign in at the till and here with:</p>
            <div className="flex items-center justify-between rounded-lg border border-border bg-raised p-3">
              <span className="font-mono text-lg font-semibold">{created.code}</span>
              <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(created.code); toast.success("Copied"); }}><Copy className="h-4 w-4" aria-hidden /> Copy</Button>
            </div>
            <p className="text-ink-muted">plus the password you set. Ask them to keep it private.</p>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function AddStaffDialog({ open, roles, onClose, onCreated }: { open: boolean; roles: StaffRole[]; onClose: () => void; onCreated: (code: string, name: string) => void }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", role: "cashier" as StaffRole, password: "", pin: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm({ name: "", email: "", phone: "", role: roles.includes("cashier") ? "cashier" : roles[0] ?? "cashier", password: "", pin: "" });
      setError(null);
    }
  }, [open, roles]);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const needsPin = form.role === "manager";

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ employeeCode: string }>("/api/staff", { body: { ...form, phone: form.phone || undefined, pin: form.pin || undefined } });
      onCreated(r.employeeCode, form.name);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not add");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Add staff member" description="An employee code is generated automatically." size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy} disabled={form.name.length < 2 || form.password.length < 8 || (needsPin && form.pin.length < 4)}>Add</Button></>}>
      <div className="space-y-4">
        <Field label="Role" required>
          {(id) => (
            <div id={id} role="radiogroup" className="flex flex-wrap gap-2">
              {roles.map((r) => (
                <button key={r} type="button" role="radio" aria-checked={form.role === r} onClick={() => set("role", r)} className={cn("h-10 cursor-pointer rounded-md border px-4 text-sm", form.role === r ? "border-primary bg-primary/10 text-ink" : "border-border text-ink-muted")}>
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required>{(id) => <Input id={id} autoFocus value={form.name} onChange={(e) => set("name", e.target.value)} />}</Field>
          <Field label="Mobile">{(id) => <Input id={id} type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />}</Field>
        </div>
        <Field label="Email" required>{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password" required hint="At least 8 characters">{(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} />}</Field>
          <Field label="Till PIN" required={needsPin} hint={needsPin ? "4–6 digits, for approving discounts and voids" : "Optional"}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" maxLength={6} value={form.pin} onChange={(e) => set("pin", e.target.value.replace(/\D/g, ""))} className="font-mono tracking-[0.3em]" />}</Field>
        </div>
        {error && <p role="alert" className="rounded-md bg-danger/10 p-2 text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}

function ResetDialog({ row, onClose, onDone }: { row: StaffRow | null; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPassword("");
    setPin("");
  }, [row]);
  async function save() {
    if (!row) return;
    setBusy(true);
    try {
      await api(`/api/staff/${row._id}`, { method: "PATCH", body: { ...(password ? { password } : {}), ...(pin ? { pin } : {}) } });
      toast.success(`Updated ${row.name}${password ? " — they have been signed out everywhere" : ""}`);
      onDone();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={Boolean(row)} onOpenChange={(v) => !v && onClose()} title={`Reset ${row?.name ?? ""}`} description="Set a new password, a new till PIN, or both." size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={!(password.length >= 8 || pin.length >= 4)}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="New password" hint="At least 8 characters">{(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Field label="New till PIN" hint="4–6 digits">{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} className="font-mono tracking-[0.3em]" />}</Field>
      </div>
    </Dialog>
  );
}
