import { Link, useSearch } from "wouter";
import {
  LogOut,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "./LanguageSelector";
import { TrialSetupCluster } from "@/components/TrialSetupCluster";
import { getDirection } from "@/lib/i18n";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { InboxActivityNavBadge } from "@/components/InboxActivityNavBadge";
import { type AppNavCategory } from "@/lib/useAppNav";


function readCollapsed(): boolean {
  try {
    return localStorage.getItem("sidebar-collapsed") === "true";
  } catch {
    return false;
  }
}

function writeCollapsed(val: boolean) {
  try {
    localStorage.setItem("sidebar-collapsed", String(val));
  } catch {}
}

const sidebarMotion = "duration-[225ms] ease-in-out motion-reduce:transition-none";

// Keep section content mounted while its height changes with the sidebar.
function SidebarSection({ visible, children }: { visible: boolean; children: ReactNode }) {
  return (
    <div
      inert={!visible}
      className={cn(
        "grid transition-[grid-template-rows,opacity]",
        sidebarMotion,
        visible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export function Sidebar({ categories }: { categories: AppNavCategory[] }) {
  const { logout, user } = useAuth();
  const { t } = useTranslation();
  const isRTL = getDirection() === "rtl";
  const commerceSearch = useSearch();
  const commerceViewParam = new URLSearchParams(commerceSearch).get("view");
  const selectedCommerceView = ["products", "orders", "shopping", "recovery", "post", "settings", "guide"].includes(commerceViewParam || "") ? commerceViewParam : "overview";
  const commerceSubnav = [
    {id:"guide", label:t("commerceEngine.guideShort"), href:"/app/ecommerce-growth-engine?view=guide"},
    {id:"overview", label:t("commerceEngine.overview"), href:"/app/ecommerce-growth-engine"},
    {id:"products", label:t("commerceEngine.products"), href:"/app/ecommerce-growth-engine?view=products"},
    {id:"orders", label:t("commerceEngine.orders"), href:"/app/ecommerce-growth-engine?view=orders"},
    {id:"shopping", label:t("commerceEngine.shopping"), href:"/app/ecommerce-growth-engine?view=shopping"},
    {id:"recovery", label:t("commerceEngine.recoveryShort"), href:"/app/ecommerce-growth-engine?view=recovery"},
    {id:"post", label:t("commerceEngine.post"), href:"/app/ecommerce-growth-engine?view=post"},
    {id:"settings", label:t("commerceEngine.settings"), href:"/app/ecommerce-growth-engine?view=settings"},
  ];

  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const [collapsedCategories, setCollapsedCategories] = useState<string[]>([]);
  const [commerceExpanded, setCommerceExpanded] = useState(true);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      writeCollapsed(next);
      return next;
    });
  };

  const toggleCategory = (category: string) => {
    setCollapsedCategories((prev) =>
      prev.includes(category)
        ? prev.filter((c) => c !== category)
        : [...prev, category]
    );
  };

  const tooltipSide = isRTL ? "left" : "right";
  const sidebarTooltipClass =
    "border border-gray-200/90 bg-gray-100 text-gray-700 text-[11px] leading-snug shadow-none px-2.5 py-1.5 font-normal";

  return (
    <TooltipProvider delayDuration={200}>
      <div
        className={cn(
          "hidden md:flex h-full min-w-0 shrink-0 flex-col overflow-hidden bg-[#282c34] text-gray-100 border-gray-700 z-20 transition-[width]",
          sidebarMotion,
          isRTL ? "border-is" : "border-ie",
          collapsed ? "w-[72px]" : "w-[200px]",
        )}
        data-testid="sidebar"
      >
        <div
          className={cn(
            "relative shrink-0 transition-[height]",
            sidebarMotion,
            collapsed ? "h-[78px]" : "h-14",
          )}
        >
          <div className={cn("absolute top-[18px] flex min-w-0 items-center gap-1.5", collapsed ? "inset-x-0 justify-center" : "start-[21px] end-12")}>
            <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-green">
              <span className="text-[11px] font-bold leading-none text-white">W</span>
            </div>
            <span className={cn(
              "truncate font-display text-sm font-medium leading-tight tracking-tight text-gray-100 transition-opacity",
              sidebarMotion,
              collapsed && "hidden",
            )}>
              WhachatCRM
            </span>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggleSidebar}
                data-testid="button-toggle-sidebar"
                className={cn(
                  "absolute flex h-8 w-8 items-center justify-center rounded-md text-gray-300 transition-[top,background-color,color] hover:bg-white/10 hover:text-white",
                  sidebarMotion,
                  collapsed ? "top-10 inset-x-0 mx-auto" : "top-3 end-[15px]",
                )}
                aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
                aria-expanded={!collapsed}
                aria-controls="desktop-sidebar-navigation"
              >
                {collapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side={tooltipSide} className={sidebarTooltipClass}>
              {collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="shrink-0 px-3 pb-2">
          <TrialSetupCluster sidebarCollapsed={collapsed} />
        </div>

        <nav id="desktop-sidebar-navigation" className={cn("min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-2 overscroll-contain [scrollbar-width:thin]", collapsed ? "px-1 [scrollbar-gutter:stable_both-edges]" : "px-3 [scrollbar-gutter:stable]")}>
          {categories.map((category) => {
            const isCategoryCollapsed = collapsedCategories.includes(category.id);
            return (
              <div key={category.id}>
                <SidebarSection visible={!collapsed}>
                  <button
                    type="button"
                    onClick={() => toggleCategory(category.id)}
                    aria-expanded={!isCategoryCollapsed}
                    className="flex w-full items-center justify-between gap-2 px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-gray-400 transition-colors hover:text-gray-100"
                    data-testid={`sidebar-section-${category.id}`}
                  >
                    <span className="truncate">{category.label}</span>
                    {isCategoryCollapsed ? <ChevronRight className="h-3 w-3 shrink-0 rtl:rotate-180" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
                  </button>
                </SidebarSection>

                <SidebarSection visible={collapsed || !isCategoryCollapsed}>
                  {category.items.map((item) => {
                    const isCommerce = item.id === "ecommerceGrowthEngine";
                    const isActive = item.active && (collapsed || !isCommerce);
                    const linkClasses = cn(
                      "group flex min-w-0 items-center rounded-lg transition-colors",
                      collapsed ? "mx-auto my-1 h-11 w-11 shrink-0 justify-center overflow-visible" : "my-0.5 h-10 w-full overflow-hidden border-s border-s-transparent ps-[9px] pe-1",
                      isActive
                        ? "border-s-gray-300 bg-white/15 font-medium text-white"
                        : "text-gray-200 hover:bg-white/10 hover:text-white",
                    );
                    const inner = (
                      <>
                        <span className="relative inline-flex shrink-0">
                          <item.icon className={cn("h-5 w-5", isActive ? "text-white" : "text-gray-300 group-hover:text-white")} />
                          {item.href === "/app/inbox" ? (
                            <InboxActivityNavBadge testId="sidebar-inbox-activity-badge" className={collapsed ? "min-w-[15px] -end-2" : undefined} />
                          ) : null}
                        </span>
                        <span className={cn("min-w-0 truncate text-sm transition-opacity", sidebarMotion, collapsed ? "hidden" : "ms-3")}>
                          {item.label}
                        </span>
                      </>
                    );

                    return (
                      <div key={item.id}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            {item.external ? (
                              <a href={item.href} target="_blank" rel="noopener noreferrer" data-testid={item.testId}
                                aria-label={item.label} className={linkClasses}>
                                {inner}
                              </a>
                            ) : (
                              <Link href={item.href}>
                                <a data-testid={item.testId} aria-label={item.label} className={linkClasses}>{inner}</a>
                              </Link>
                            )}
                          </TooltipTrigger>
                          <TooltipContent side={tooltipSide} className={sidebarTooltipClass}>
                            {item.label}
                          </TooltipContent>
                        </Tooltip>

                        {isCommerce && (
                          <SidebarSection visible={!collapsed}>
                            <button
                              type="button"
                              data-testid="ecommerce-sidebar-toggle"
                              aria-label={commerceExpanded ? t("nav.collapseCommerce") : t("nav.expandCommerce")}
                              aria-expanded={commerceExpanded}
                              onClick={() => setCommerceExpanded(v => !v)}
                              className="ms-9 mb-1 mt-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold text-blue-300 hover:bg-white/10 hover:text-blue-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-300"
                            >
                              {commerceExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 rtl:rotate-180" />}
                              <span>{commerceExpanded ? t("commerceEngine.hideModules") : t("commerceEngine.showModules")}</span>
                            </button>
                            {commerceExpanded && (
                              <div className="ms-4 border-s border-gray-600 ps-3" data-testid="ecommerce-sidebar-modules">
                                {commerceSubnav.map(module => {
                                  const isSelected = item.active && selectedCommerceView === module.id;
                                  return (
                                    <Link key={module.id} href={module.href}>
                                      <a data-testid={`ecommerce-sidebar-${module.id}`}
                                        aria-current={isSelected ? "page" : undefined}
                                        className={cn("block truncate rounded-md px-2 py-1.5 text-xs transition-colors",
                                          isSelected ? "bg-white/15 font-semibold text-blue-200" : "text-gray-300 hover:text-white hover:bg-white/10")}>
                                        {module.label}
                                      </a>
                                    </Link>
                                  );
                                })}
                              </div>
                            )}
                          </SidebarSection>
                        )}
                      </div>
                    );
                  })}
                </SidebarSection>
              </div>
            );
          })}
        </nav>

        <div className={cn("shrink-0 border-t border-gray-700 pb-3 pt-3", collapsed ? "px-1" : "px-3")}>
          <SidebarSection visible={!collapsed}>
            <div className="w-[175px]">
              {user && (
                <div className="mb-1 px-2">
                  <div className="text-[10px] font-medium text-gray-400">{t("common.signedInAs", "Signed in as")}</div>
                  <div className="truncate text-xs font-medium text-gray-100">{user.name}</div>
                </div>
              )}
              <div className="mb-2 px-2">
                <LanguageSelector variant="default" className="w-full justify-start text-gray-200 hover:bg-white/10 hover:text-white" />
              </div>
            </div>
          </SidebarSection>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={logout}
                data-testid="button-logout"
                aria-label={t("common.logout", "Logout")}
                className={cn("flex items-center overflow-hidden rounded-lg text-gray-300 transition-colors hover:bg-red-500/15 hover:text-red-200", collapsed ? "mx-auto h-11 w-11 justify-center" : "h-10 w-full ps-[10px]")}
              >
                <LogOut className="h-5 w-5 shrink-0" />
                <span className={cn("whitespace-nowrap font-medium transition-opacity", sidebarMotion, collapsed ? "hidden" : "ms-3")}>
                  {t("common.logout", "Logout")}
                </span>
              </button>
            </TooltipTrigger>
            {collapsed && (
              <TooltipContent side={tooltipSide} className={sidebarTooltipClass}>
                {t("common.logout", "Logout")}
              </TooltipContent>
            )}
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  );
}
