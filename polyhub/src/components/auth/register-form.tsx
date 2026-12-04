"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { createClient } from "@/lib/supabase/client";
import { createEmailFlowClient } from "@/lib/supabase/email-flow";
import type { Catalog } from "@/lib/types";
import { registerSchema, usernameSchema } from "@/lib/validations";

export function RegisterForm({
  catalog,
  defaultCourseId,
  next,
}: {
  catalog: Catalog;
  defaultCourseId: string;
  next: string;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [courseId, setCourseId] = useState(defaultCourseId);
  const [branchId, setBranchId] = useState("");
  const [semester, setSemester] = useState("");
  const [usernameStatus, setUsernameStatus] = useState<"idle" | "checking" | "free" | "taken">("idle");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const branches = useMemo(() => catalog.branches.filter((b) => b.course_id === courseId), [catalog.branches, courseId]);

  async function checkUsername() {
    const candidate = username.trim().toLowerCase();
    if (!usernameSchema.safeParse(candidate).success) {
      setUsernameStatus("idle");
      return;
    }
    setUsernameStatus("checking");
    const supabase = createClient();
    const { data } = await supabase.rpc("is_username_available", { p_username: candidate });
    setUsernameStatus(data ? "free" : "taken");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setInfo(null);
    const parsed = registerSchema.safeParse({
      username,
      displayName,
      email,
      password,
      courseId,
      branchId,
      semester,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form.");
      return;
    }

    setBusy(true);
    // The confirmation e-mail must carry a token hash that /auth/confirm can
    // verify in any browser, so the request is sent without a PKCE challenge.
    const auth = createEmailFlowClient();
    const { data, error: signUpError } = await auth.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        // The confirmation e-mail must return to the site the account was
        // created on (and continue to `next` after the link is opened).
        emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}`,
        data: {
          username: parsed.data.username,
          display_name: parsed.data.displayName,
          course_id: parsed.data.courseId || null,
          branch_id: parsed.data.branchId || null,
          semester: parsed.data.semester || null,
        },
      },
    });
    setBusy(false);

    if (signUpError) {
      const message = signUpError.message.toLowerCase();
      if (message.includes("username_taken")) setError("That username is already taken.");
      else if (message.includes("invalid_username"))
        setError("Choose a username with 3-24 lowercase letters, numbers or underscores.");
      else if (message.includes("already")) setError("An account with this email already exists. Try signing in.");
      else if (message.includes("password")) setError("Choose a stronger password (at least 8 characters).");
      else setError("Could not create the account. Please check your details and try again.");
      return;
    }

    if (data.session) {
      // Confirmation is switched off for this project, so the account is
      // signed in right away. The e-mail client keeps nothing, so hand the
      // session to the app's own client.
      const { error: sessionError } = await createClient().auth.setSession(data.session);
      if (!sessionError) {
        // Navigate only, for the same reason as in LoginForm.
        router.push(next);
        return;
      }
    }
    setRegisteredEmail(parsed.data.email);
    setInfo("Account created. Check your inbox for a confirmation link, then sign in.");
  }

  async function resendConfirmation() {
    if (!registeredEmail) return;
    setError(null);
    setBusy(true);
    const auth = createEmailFlowClient();
    const { error: resendError } = await auth.auth.resend({
      type: "signup",
      email: registeredEmail,
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
    });
    setBusy(false);
    if (resendError) {
      setError("Could not send the confirmation email right now. Please try again later.");
      return;
    }
    setInfo("A new confirmation link is on its way. Check your inbox, then sign in.");
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {error && <Alert variant="error">{error}</Alert>}
      {info && <Alert variant="success">{info}</Alert>}
      {registeredEmail && (
        <Button type="button" variant="secondary" className="w-full" onClick={() => void resendConfirmation()} disabled={busy}>
          {busy ? <Spinner /> : <Mail className="h-4 w-4" />}
          Resend confirmation email
        </Button>
      )}

      <Field
        label="Username"
        htmlFor="reg-username"
        required
        hint={
          usernameStatus === "taken"
            ? "That username is taken"
            : usernameStatus === "free"
              ? "Username is available"
              : "3-24 lowercase letters, numbers or underscores. Shown instead of your email."
        }
        error={usernameStatus === "taken" ? "Choose another username" : undefined}
      >
        <Input
          id="reg-username"
          value={username}
          autoComplete="username"
          onChange={(event) => {
            setUsername(event.target.value);
            setUsernameStatus("idle");
          }}
          onBlur={() => void checkUsername()}
          placeholder="abin_k"
        />
      </Field>

      <Field label="Display name" htmlFor="reg-name" required>
        <Input
          id="reg-name"
          value={displayName}
          autoComplete="name"
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="Abin K"
        />
      </Field>

      <Field label="Email" htmlFor="reg-email" required hint="Used only to sign in. Never displayed publicly.">
        <Input
          id="reg-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </Field>

      <Field label="Password" htmlFor="reg-password" required hint="At least 8 characters">
        <Input
          id="reg-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Course" htmlFor="reg-course">
          <Select
            id="reg-course"
            value={courseId}
            onChange={(event) => {
              setCourseId(event.target.value);
              setBranchId("");
            }}
          >
            <option value="">Select a course</option>
            {catalog.courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Branch" htmlFor="reg-branch">
          <Select id="reg-branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            <option value="">Not set</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name} ({branch.code})
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Current semester" htmlFor="reg-semester">
        <Select id="reg-semester" value={semester} onChange={(event) => setSemester(event.target.value)}>
          <option value="">Not set</option>
          {[1, 2, 3, 4, 5, 6].map((number) => (
            <option key={number} value={number}>
              Semester {number}
            </option>
          ))}
        </Select>
      </Field>

      <Button type="submit" size="lg" className="w-full" disabled={busy || usernameStatus === "taken"}>
        {busy ? <Spinner /> : <UserPlus className="h-4 w-4" />}
        Create account
      </Button>

      <p className="text-center text-xs text-muted">
        By creating an account you agree to the{" "}
        <a href="/terms" className="underline hover:text-ink">
          terms
        </a>{" "}
        and{" "}
        <a href="/privacy" className="underline hover:text-ink">
          privacy policy
        </a>
        .
      </p>
    </form>
  );
}
