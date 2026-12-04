"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { AppRole, Profile } from "@/lib/types";

interface AuthState {
  user: User | null;
  profile: Profile | null;
  role: AppRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  user: null,
  profile: null,
  role: "student",
  isAdmin: false,
  isSuperAdmin: false,
  refresh: async () => undefined,
  signOut: async () => undefined,
});

export function AuthProvider({
  initialUser,
  initialProfile,
  initialRole,
  children,
}: {
  initialUser: User | null;
  initialProfile: Profile | null;
  initialRole: AppRole;
  children: ReactNode;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [user, setUser] = useState<User | null>(initialUser);
  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [role, setRole] = useState<AppRole>(initialRole);

  const loadProfile = useCallback(
    async (userId: string) => {
      const [profileResult, roleResult] = await Promise.all([
        supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
      ]);
      setProfile(profileResult.data ?? null);
      setRole(roleResult.data?.role ?? "student");
    },
    [supabase],
  );

  // Keep in sync with the server-rendered session (after router.refresh() or a
  // navigation that re-renders the layout). Adjusting state during render is the
  // React-recommended way to react to changed props; doing it in an effect would
  // first render the whole app with stale state.
  const [serverState, setServerState] = useState({ initialUser, initialProfile, initialRole });
  if (
    serverState.initialUser !== initialUser ||
    serverState.initialProfile !== initialProfile ||
    serverState.initialRole !== initialRole
  ) {
    setServerState({ initialUser, initialProfile, initialRole });
    setUser(initialUser);
    setProfile(initialProfile);
    setRole(initialRole);
  }

  // The listener only updates client state. It deliberately does not call
  // router.refresh(): a refresh of the page the user is leaving (a sign-in page
  // after signing in, a protected page after signing out) is redirected by the
  // proxy, and the Next.js client cannot decode a redirected RSC response — it
  // logs an error and falls back to a full page load. The forms navigate instead.
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (nextUser) {
        void loadProfile(nextUser.id);
      } else {
        setProfile(null);
        setRole("student");
      }
    });
    return () => subscription.unsubscribe();
  }, [supabase, loadProfile]);

  const refresh = useCallback(async () => {
    const {
      data: { user: current },
    } = await supabase.auth.getUser();
    setUser(current);
    if (current) await loadProfile(current.id);
    router.refresh();
  }, [supabase, loadProfile, router]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setRole("student");
    // Navigate only: a refresh of the protected page the user is leaving would
    // be redirected by the proxy (see the auth-state listener).
    router.push("/");
  }, [supabase, router]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      profile,
      role,
      isAdmin: role === "moderator" || role === "super_admin",
      isSuperAdmin: role === "super_admin",
      refresh,
      signOut,
    }),
    [user, profile, role, refresh, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
