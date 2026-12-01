import { useEffect, useRef, useState } from "react";
import { isPublicLocaleAuthoritativePath } from "@shared/localeRoutes";
import type { UserLanguage } from "@shared/userLanguage";
import { useAuth } from "@/lib/auth-context";
import { changeLanguage, getCurrentLanguage } from "@/lib/i18n";
import {
  isCustomerAuthFlow,
  localizedPublicLanguage,
  rememberAuthFlowLanguage,
  resolveAuthFlowLanguage,
} from "@/lib/customerLanguage";

// Keep auth forms off screen until the language bundle and document direction agree.
export function useAuthFlowLanguage(pathname: string): boolean {
  const { user, isLoading } = useAuth();
  const fromPublic = useRef<UserLanguage | null>(null);
  const [preparedPath, setPreparedPath] = useState<string | null>(null);
  const authFlow = isCustomerAuthFlow(pathname);

  useEffect(() => {
    if (isPublicLocaleAuthoritativePath(pathname)) {
      fromPublic.current = localizedPublicLanguage(pathname);
    }
    if (!authFlow) {
      setPreparedPath(null);
      return;
    }
    if (isLoading || preparedPath === pathname) return;

    let active = true;
    const explicit = fromPublic.current;
    void (async () => {
      const language = await resolveAuthFlowLanguage(pathname, explicit, user?.language);
      if (!active) return;
      if (getCurrentLanguage() !== language) {
        await changeLanguage(language, () => active && window.location.pathname === pathname);
      }
      if (!active) return;
      fromPublic.current = null;
      rememberAuthFlowLanguage(getCurrentLanguage());
      setPreparedPath(pathname);
    })();
    return () => { active = false; };
  }, [authFlow, isLoading, pathname, preparedPath, user?.language]);

  return !authFlow || preparedPath === pathname;
}
