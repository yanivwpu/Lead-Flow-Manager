import { recordMobileTiming, syncMobileDiagnostics } from "./mobileDiagnostics";
import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { useLocation } from "wouter";
import i18n from "@/lib/i18n";
import { toast } from "@/hooks/use-toast";
import { trackSignUp } from "@/lib/ga4Events";
import { queryClient } from "@/lib/queryClient";
import { resolveLogoutLandingUrl } from "@/lib/logoutRedirect";
import {
  applyDatabaseLanguagePreference,
  bindLoginLanguage,
  clearLoginLanguage,
  clearSignInLanguageSelection,
  getSignInLanguageSelection,
  restoreLoginLanguage,
  saveLoginLanguage,
  clearExplicitLanguageSelection,
  resolveSignupLanguagePreference,
} from "@/lib/userLanguagePreference";
import {
  clearAccountLocalHints,
  fetchAuthoritativeSessionUser,
  fetchAuthoritativeSessionUserResult,
  takeDashboardSessionProbe,
  resetAccountQueryCache,
  sessionIdentitiesMatch,
  type SessionUser,
} from "@/lib/accountQueryScope";
import {
  classifyLoginHttpStatus,
  parseRetryAfterHeader,
  type LoginAttemptResult,
} from "@/lib/authErrorMessages";
import { holdUntilAfterSessionStatus, shouldSkipSessionProbe } from "@/lib/sessionProbePolicy";
import {
  rememberPendingVerificationEmail,
  rememberPendingVerificationSend,
} from "@/lib/pendingVerification";

interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  role?: string | null;
  emailVerifiedAt?: string | null;
  /** Set when a self-service deletion request has been recorded (pending processing). */
  deletionRequestedAt?: string | null;
  /** Saved account language preference from /api/auth/me (en | es | he). */
  language?: string | null;
  loginLanguage?: string | null;
  canUseMobileDiagnostics?: true;
}

export type SignupOptions = {
  phoneNumber?: string;
  businessName?: string;
  turnstileToken?: string | null;
  /** Honeypot — must stay empty for real users */
  website?: string;
};

export type SignupResult = {
  success: boolean;
  pendingVerification?: boolean;
  emailSent?: boolean;
  error?: string;
};

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  /** True after a no-store /api/auth/me confirms cookie identity matches `user`. */
  sessionAligned: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<LoginAttemptResult>;
  signup: (
    name: string,
    email: string,
    password: string,
    options?: SignupOptions,
  ) => Promise<SignupResult>;
  logout: () => void;
  refreshSession: () => Promise<void>;
  resendVerification: (email: string) => Promise<{ ok: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function asAppUser(session: SessionUser): User {
  return session as unknown as User;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionAligned, setSessionAligned] = useState(false);
  const [location, setLocation] = useLocation();
  const userRef = useRef<User | null>(null);
  const mismatchAttemptsRef = useRef(0);
  const sessionHoldUntilRef = useRef(0);
  const sessionUpdate = useRef(0);

  const replaceSessionUser = useCallback(async (next: User | null, aligned: boolean, deferLocale = false) => {
    const update = ++sessionUpdate.current;
    const prevId = userRef.current?.id ?? null;
    const nextId = next?.id ?? null;
    if (prevId !== nextId) {
      if (prevId) {
        setSessionAligned(false);
      }
      clearExplicitLanguageSelection();
      if (nextId) restoreLoginLanguage(nextId, next?.loginLanguage);
      else clearLoginLanguage();
      resetAccountQueryCache(queryClient);
      clearAccountLocalHints();
    }
    syncMobileDiagnostics(aligned && next?.canUseMobileDiagnostics === true ? next.id : undefined);
    if (next && !deferLocale) {
      await applyDatabaseLanguagePreference(next.language, () => update === sessionUpdate.current);
    }
    if (update !== sessionUpdate.current) return;
    userRef.current = next;
    setUser(next);
    setSessionAligned(aligned && !!nextId);
    if (nextId && aligned && !deferLocale) {
      void saveLoginLanguage(nextId).then(ok => {
        if (!ok && userRef.current?.id === nextId) {
          toast({ description: i18n.t("language.saveFailed"), variant: "destructive" });
        }
      });
    }
  }, []);

  const refreshSession = useCallback(async (reason: "mount" | "focus" | "manual" = "manual") => {
    if (
      shouldSkipSessionProbe({
        now: Date.now(),
        holdUntil: sessionHoldUntilRef.current,
        hasLocalUser: !!userRef.current,
        reason,
      })
    ) {
      return;
    }
    try {
      const startedAt = sessionUpdate.current;
      const early = reason === "mount" ? takeDashboardSessionProbe() : undefined;
      const result = await (early ?? fetchAuthoritativeSessionUserResult());
      if (startedAt !== sessionUpdate.current) return;
      if (result.status === 401 || result.status === 429 || result.status === 0) {
        sessionHoldUntilRef.current = holdUntilAfterSessionStatus(
          result.status,
          result.retryAfterSec,
          Date.now(),
        );
      } else {
        sessionHoldUntilRef.current = 0;
      }
      if (result.status === 429 || result.status === 0) {
        // Do not treat rate-limit / network as signed-out.
        return;
      }
      const session = result.user;
      const currentId = userRef.current?.id ?? null;
      if (!session) {
        clearLoginLanguage();
        mismatchAttemptsRef.current = 0;
        await replaceSessionUser(null, false);
        return;
      }
      if (currentId && !sessionIdentitiesMatch(currentId, session.id)) {
        mismatchAttemptsRef.current += 1;
        if (mismatchAttemptsRef.current > 2) {
          await replaceSessionUser(null, false);
          return;
        }
        await replaceSessionUser(asAppUser(session), true);
        mismatchAttemptsRef.current = 0;
        return;
      }
      mismatchAttemptsRef.current = 0;
      await replaceSessionUser(asAppUser(session), true);
    } catch (error) {
      sessionHoldUntilRef.current = holdUntilAfterSessionStatus(0, null, Date.now());
      console.error("Failed to refresh session:", error);
    }
  }, [replaceSessionUser]);

  useEffect(() => {
    const startedAt = performance.now();
    (async () => {
      try {
        await refreshSession("mount");
      } finally {
        setIsLoading(false);
        // Only record startup after the authoritative session confirms diagnostics access.
        recordMobileTiming("auth-start", undefined, undefined, startedAt);
        recordMobileTiming("auth-ready", startedAt);
      }
    })();
  }, [refreshSession]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "hidden") return;
      void refreshSession("focus");
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshSession]);

  // Restore DB language once auth is known (and when leaving public URL-locale routes).
  useEffect(() => {
    if (isLoading || !user || location === "/auth") return;
    void applyDatabaseLanguagePreference(user.language);
  }, [user?.id, user?.language, location, isLoading]);

  const login = async (email: string, password: string, rememberMe: boolean = false): Promise<LoginAttemptResult> => {
    try {
      const loginLanguage = getSignInLanguageSelection();
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, rememberMe, ...(loginLanguage ? { loginLanguage } : {}) }),
        credentials: "include",
        cache: "no-store",
      });

      if (!response.ok) {
        const retryAfterSec = parseRetryAfterHeader(response.headers.get("Retry-After"));
        return {
          ok: false,
          status: response.status,
          retryAfterSec,
          errorKind: classifyLoginHttpStatus(response.status),
        };
      }

      sessionHoldUntilRef.current = 0;
      let session = await fetchAuthoritativeSessionUser();
      if (!session) {
        await new Promise((r) => setTimeout(r, 400));
        session = await fetchAuthoritativeSessionUser();
      }
      if (!session) {
        await replaceSessionUser(null, false);
        return { ok: false, status: 500, errorKind: "server" };
      }
      bindLoginLanguage(session.id, session.language, loginLanguage);
      await replaceSessionUser(asAppUser(session), true, true);
      const pending = session.emailVerifiedAt === null;
      if (pending && typeof session.email === "string") {
        rememberPendingVerificationEmail(session.email);
      }
      return { ok: true, pendingVerification: pending };
    } catch (error) {
      console.error("Login error:", error);
      return { ok: false, status: 0, errorKind: "network" };
    }
  };

  const signup = async (
    name: string,
    email: string,
    password: string,
    options: SignupOptions = {},
  ): Promise<SignupResult> => {
    try {
      const language = resolveSignupLanguagePreference();
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          phoneNumber: options.phoneNumber || "",
          businessName: options.businessName || "",
          turnstileToken: options.turnstileToken || undefined,
          website: options.website || "",
          language,
        }),
        credentials: "include",
        cache: "no-store",
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.pendingVerification) {
        const pendingEmail = typeof data.email === "string" ? data.email : email;
        rememberPendingVerificationEmail(pendingEmail);
        rememberPendingVerificationSend(data.emailSent !== false);
        if (data.sessionEstablished) {
          await refreshSession();
        }
        return {
          success: true,
          pendingVerification: true,
          emailSent: data.emailSent !== false,
        };
      }

      if (response.ok && data.id) {
        const session = await fetchAuthoritativeSessionUser();
        if (!session || session.id !== data.id) {
          await replaceSessionUser(null, false);
          return { success: false, error: "Could not start a signed-in session. Please log in." };
        }
        await replaceSessionUser(asAppUser(session), true);
        trackSignUp({ method: "email", plan: "free", userId: session.id });
        return { success: true };
      }

      console.error("Signup failed:", response.status, data);
      return { success: false, error: data.error || "Signup failed" };
    } catch (error) {
      console.error("Signup error:", error);
      return { success: false, error: "Network error - please try again" };
    }
  };

  const resendVerification = async (email: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        return { ok: false, error: data.error || "Too many requests. Please try again shortly." };
      }
      if (data.honest) {
        if (data.emailSent === false || !response.ok) {
          return { ok: false, error: data.error || "We couldn't send the verification email. Please try again." };
        }
        return { ok: true };
      }
      if (!response.ok) {
        return { ok: false, error: data.error || "Please try again shortly." };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error - please try again" };
    }
  };

  const logout = async () => {
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        // Do not present a signed-out UI or leave this origin if the session is still active.
        console.error("Logout failed:", response.status);
        return;
      }

      resetAccountQueryCache(queryClient);
      clearAccountLocalHints();
      sessionUpdate.current++;
      clearExplicitLanguageSelection();
      clearLoginLanguage();
      clearSignInLanguageSelection();
      syncMobileDiagnostics(undefined);
      userRef.current = null;
      setUser(null);
      setSessionAligned(false);
      // Keep whachatcrm_language — not auth-sensitive; public URL locale still wins on marketing pages.
      const landingUrl = resolveLogoutLandingUrl(window.location.origin);
      if (landingUrl) {
        window.location.replace(landingUrl);
      } else {
        setLocation("/");
      }
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  return (
    <AuthContext.Provider
      value={{ user, isLoading, sessionAligned, login, signup, logout, refreshSession, resendVerification }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
