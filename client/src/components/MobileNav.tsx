import { recordMobileNavigationHandler } from "@/lib/mobileDiagnostics";
import { Link } from "wouter";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCallback, useState, type FocusEvent } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAuth } from "@/lib/auth-context";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { InboxActivityNavBadge } from "@/components/InboxActivityNavBadge";
import { type AppNavCategory, type AppNavLinkItem } from "@/lib/useAppNav";

function scrollFocusedNavItemIntoView(event: FocusEvent<HTMLElement>) {
  event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function MobileNav({ primaryItems, moreCategories }: {
  primaryItems: AppNavLinkItem[];
  moreCategories: AppNavCategory[];
}) {
  const [open, setOpen] = useState(false);
  const { logout, user } = useAuth();
  const { t, i18n } = useTranslation();
  const isRTL = i18n.dir() === "rtl";

  const bindMoreListRef = useCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = 0;
  }, []);

  return (
    <div className="md:hidden absolute inset-x-0 bottom-0 z-50 h-[calc(3.5rem+env(safe-area-inset-bottom,0px))] border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]" dir={isRTL ? "rtl" : "ltr"}>
      <nav aria-label={t("nav.mobileNavigation")} className="flex items-center justify-around h-full px-2">
        {primaryItems.map((item) => {
          return (
            <Link
              key={item.id}
              href={item.href}
              onClick={recordMobileNavigationHandler}
              aria-current={item.active ? "page" : undefined}
              data-testid={`mobile-nav-${item.mobileTestId}`}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center px-3 py-1 rounded-lg transition-colors",
                item.active ? "text-brand-green" : "text-gray-500"
              )}
            >
              <span className="relative inline-flex">
                <item.icon className="h-5 w-5" />
                {item.id === "inbox" ? (
                  <InboxActivityNavBadge testId="mobile-nav-inbox-activity-badge" />
                ) : null}
              </span>
              <span className="text-[10px] mt-0.5 font-medium">{item.label}</span>
            </Link>
          );
        })}

        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button
              data-testid="mobile-nav-more"
              className="flex min-h-11 flex-col items-center justify-center px-3 py-1 rounded-lg text-gray-500"
            >
              <Menu className="h-5 w-5" />
              <span className="text-[10px] mt-0.5 font-medium">{t("nav.more", "More")}</span>
            </button>
          </SheetTrigger>
          <SheetContent
            aria-describedby={undefined}
            side="bottom"
            overlayClassName="backdrop-blur-none data-[state=closed]:animate-none!"
            dir={isRTL ? "rtl" : "ltr"}
            className="flex max-h-[70dvh] flex-col gap-0 overflow-hidden rounded-t-2xl pb-0 data-[state=closed]:animate-none!"
          >
            <SheetHeader className="shrink-0 flex-row items-center justify-between space-y-0 pe-8 text-start">
              <SheetTitle className="flex items-center gap-2">
                <div className="h-5 w-5 bg-brand-green rounded-md flex items-center justify-center">
                  <span className="text-white font-bold text-xs">W</span>
                </div>
                <span className="font-display text-gray-900">WhachatCRM</span>
              </SheetTitle>
              <LanguageSelector variant="compact" className="size-11 shrink-0" />
            </SheetHeader>
            <div
              ref={bindMoreListRef}
              data-testid="mobile-more-nav-list"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]"
            >
              <div className="space-y-4">
                {moreCategories.map((category) => (
                  <div key={category.id} data-testid={`mobile-section-${category.id}`}>
                    <div className="px-1 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      {category.label}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {category.items.map((item) =>
                        item.external ? (
                          <a
                            key={item.id}
                            href={item.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setOpen(false)}
                            onFocus={scrollFocusedNavItemIntoView}
                            data-testid={`mobile-menu-${item.mobileTestId}`}
                            className="block p-3 rounded-lg text-center font-medium transition-colors bg-gray-50 text-gray-700 hover:bg-gray-100"
                          >
                            {item.label}
                          </a>
                        ) : (
                          <Link
                            key={item.id}
                            href={item.href}
                            onClick={() => {
                              recordMobileNavigationHandler();
                              setOpen(false);
                            }}
                            onFocus={scrollFocusedNavItemIntoView}
                            data-testid={`mobile-menu-${item.mobileTestId}`}
                            className={cn(
                              "block touch-manipulation p-3 rounded-lg text-center font-medium active:bg-brand-green/10",
                              item.active
                                ? "bg-brand-green/10 text-brand-green"
                                : "bg-gray-50 text-gray-700 hover:bg-gray-100"
                            )}
                          >
                            {item.label}
                          </Link>
                        )
                      )}
                    </div>
                  </div>
                ))}
                <button
                  onClick={() => {
                    setOpen(false);
                    logout();
                  }}
                  onFocus={scrollFocusedNavItemIntoView}
                  data-testid="mobile-menu-logout"
                  className="block w-full p-3 rounded-lg text-center font-medium bg-red-50 text-red-600 hover:bg-red-100 transition-colors"
                >
                  {t("common.logout", "Logout")}
                </button>
              </div>
              {user && (
                <div className="border-t mt-4 pt-3 pb-2 text-center text-xs text-gray-500">
                  {t("common.signedInAs", "Signed in as")}{" "}
                  <span className="font-medium text-gray-700">{user.name}</span>
                </div>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </nav>
    </div>
  );
}
