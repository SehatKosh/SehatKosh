"use client";

import React from "react";
import { clearSessionProfile, getSessionProfile, type SessionProfile } from "@/lib/session";
import { initials } from "@/lib/display";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Stethoscope,
  UserCheck,
  ShieldAlert,
  FlaskConical,
  Users,
  ClipboardList,
  Search,
  LayoutDashboard,
  Upload,
  BookOpen,
  Microscope,
  LogOut,
  Building2,
  ChevronLeft,
  ChevronRight,
  ScrollText,
  Hospital,
  FileArchive,
  Globe,
  ShieldCheck,
  DatabaseZap,
  Heart,
  Clock,
  Activity,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType<{ className?: string }>;
}

interface PortalConfig {
  key: string;
  prefix: string;
  label: string;
  roleLabel: string;
  icon: React.ElementType<{ className?: string }>;
  accentClass: string;
  staffName: string;
  navItems: NavItem[];
}

const PORTALS: PortalConfig[] = [
  {
    key: "doctor",
    prefix: "/doctor",
    label: "SehatKosh MD",
    roleLabel: "Doctor",
    icon: Stethoscope,
    accentClass: "bg-blue-600",
    staffName: "Dr. Tariq Khan",
    navItems: [
      { href: "/doctor/queue", label: "Patient Queue", icon: ClipboardList },
    ],
  },
  {
    key: "registrar",
    prefix: "/registrar",
    label: "SehatKosh Desk",
    roleLabel: "Registrar",
    icon: UserCheck,
    accentClass: "bg-emerald-600",
    staffName: "Sana Perveen",
    navItems: [
      { href: "/registrar", label: "Patient Intake", icon: Search },
    ],
  },
  {
    key: "admin",
    prefix: "/admin",
    label: "Super Admin",
    roleLabel: "Super admin",
    icon: ShieldAlert,
    accentClass: "bg-violet-600",
    staffName: "Platform Administrator",
    navItems: [
      { href: "/admin/overview", label: "Platform Overview", icon: LayoutDashboard },
      { href: "/admin/hospitals", label: "Hospital Licensing", icon: Globe },
      { href: "/admin/quorum", label: "Quorum Security", icon: ShieldCheck },
      { href: "/admin/anonymize", label: "Anonymization Engine", icon: DatabaseZap },
      { href: "/admin/audit-logs", label: "Audit Ledger", icon: ScrollText },
    ],
  },
  {
    key: "hospital-admin",
    prefix: "/hospital-admin",
    label: "Hospital Admin",
    roleLabel: "Hospital admin",
    icon: Hospital,
    accentClass: "bg-indigo-600",
    staffName: "Hospital Administrator",
    navItems: [
      { href: "/hospital-admin/roster", label: "Staff & Credentials", icon: Users },
      { href: "/hospital-admin/ingest", label: "Paper Ingestion", icon: Upload },
      { href: "/hospital-admin/research", label: "Research Clearinghouse", icon: FileArchive },
    ],
  },
  {
    key: "researcher",
    prefix: "/research",
    label: "SehatKosh Research",
    roleLabel: "Researcher",
    icon: FlaskConical,
    accentClass: "bg-amber-600",
    staffName: "Research Officer",
    navItems: [
      { href: "/research/explorer", label: "Case Explorer", icon: Microscope },
      { href: "/research/cases", label: "Case Studies", icon: BookOpen },
    ],
  },
];

interface SidebarProps {
  onCommandK?: () => void;
}

export function Sidebar({ onCommandK }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  // Derive active portal purely from URL
  const activePortal =
    PORTALS.find((p) => pathname.startsWith(p.prefix)) ?? PORTALS[0];

  const PortalIcon = activePortal.icon;

  const [me, setMe] = useState<SessionProfile | null>(null);
  useEffect(() => setMe(getSessionProfile()), []);

  const handleSignOut = () => {
    clearSessionProfile();
    window.location.href = "/login";
  };

  return (
    <aside
      className={cn(
        "relative flex flex-col h-full bg-white border-r border-border transition-all duration-300 shrink-0",
        collapsed ? "w-20" : "w-72"
      )}
    >
      {/* Toggle */}
      <button
        onClick={() => setCollapsed((v) => !v)}
        className="absolute -right-3 top-6 z-10 h-6 w-6 rounded-full border border-border bg-white shadow-sm flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-slate-50 transition-colors"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        id="sidebar-collapse-btn"
      >
        {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronLeft className="h-3 w-3" />}
      </button>

      {/* Logo & identity with role integrated */}
      <div className={cn("flex items-center gap-3 px-4 py-5 border-b border-border", collapsed && "justify-center px-2")}>
        <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center text-white shrink-0", activePortal.accentClass)}>
          <PortalIcon className="h-5 w-5" />
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <p className="text-base font-bold text-foreground leading-tight truncate">{activePortal.label}</p>
            <p className="text-sm text-muted-foreground truncate">{activePortal.roleLabel}</p>
          </div>
        )}
      </div>

      {/* Search / Command K — Doctor only */}
      {!collapsed && activePortal.key === "doctor" && (
        <div className="px-3 py-3 border-b border-border">
          <button
            onClick={onCommandK}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg bg-slate-50 border border-border text-sm text-muted-foreground hover:bg-slate-100 hover:text-foreground transition-colors text-left"
            id="sidebar-command-k"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="flex-1 truncate">Search patients...</span>
            <kbd className="hidden sm:inline-flex items-center gap-0.5 rounded border border-border px-1.5 text-xs font-mono">⌘K</kbd>
          </button>
        </div>
      )}

      {/* Nav items */}
      <nav className="flex-1 px-2 py-4 space-y-3 overflow-y-auto">
        <div className="space-y-1">
          {activePortal.navItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 px-4 min-h-[52px] rounded-lg text-base font-medium transition-colors",
                  isActive ? "bg-blue-50 text-primary font-semibold" : "text-slate-700 hover:bg-slate-50 hover:text-slate-900",
                  collapsed && "justify-center px-2"
                )}
                title={collapsed ? item.label : undefined}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </div>

      </nav>

      {/* Signed-in user */}
      <div className={cn("px-3 py-4 border-t border-border flex items-center gap-3", collapsed && "justify-center px-2")}>
        <span className="h-11 w-11 rounded-full bg-slate-100 text-slate-700 text-base font-semibold flex items-center justify-center shrink-0" title={collapsed ? me?.display_name : undefined}>
          {initials(me?.display_name)}
        </span>
        {!collapsed && (
          <div className="min-w-0">
            <p className="text-base font-semibold text-slate-900 truncate">{me?.display_name ?? "Not signed in"}</p>
            <p className="text-sm text-slate-600 truncate">{activePortal.roleLabel}</p>
          </div>
        )}
      </div>

      {/* Sign out */}
      <div className={cn("px-2 py-3 border-t border-border", collapsed && "px-2")}>
        <button
          onClick={handleSignOut}
          className={cn("w-full flex items-center gap-3 px-4 min-h-[52px] rounded-lg text-base font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 transition-colors", collapsed && "justify-center px-2")}
          title={collapsed ? "Sign out" : undefined}
          id="sidebar-signout-btn"
        >
          <LogOut className="h-5 w-5 shrink-0" />
          {!collapsed && <span>Sign out</span>}
        </button>
      </div>
    </aside>
  );
}
