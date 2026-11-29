"use client";

// The frame of the phone app: a slim top bar, the page, and tabs at the bottom
// (Home, Tools, Account). Also wires the native bits: Android back button, status
// bar, and files shared to Readily from other apps.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "../AuthProvider";
import { Grid, Home, Logo, User } from "../Icons";
import { setHandoff } from "@/lib/handoff";
import { SITE } from "@/lib/site";

// Legal and company pages open from the website, where the business details are filled in.
const WEB_PAGES = /^\/(privacy|terms|impressum|about|refunds)\/?$/;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { session } = useAuth();

  useEffect(() => {
    let alive = true;
    (async () => {
      const n = await import("@/lib/native");
      if (!alive || !n.isNative()) return;
      await n.setupShell(() => {
        if (location.pathname === "/" || history.length <= 1) return false;
        router.back();
        return true;
      });
      await n.onSharedFiles((files) => {
        setHandoff(files);
        router.push(files.length === 1 ? "/workspace/" : "/?shared=1");
      });
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [router]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.getAttribute("href")) return;
      const url = new URL(a.href, location.href);
      if (!/^https?:$/.test(url.protocol) || a.hasAttribute("download")) return;
      const external = url.origin !== location.origin;
      if (!external && !WEB_PAGES.test(url.pathname)) return;
      e.preventDefault();
      e.stopPropagation();
      const target = external ? url.href : `${SITE.url}${url.pathname.replace(/\/?$/, "/")}`;
      import("@/lib/native")
        .then((n) => (n.isNative() ? n.openWeb(target) : void window.open(target, "_blank", "noopener")))
        .catch(() => {});
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const tab = pathname === "/" || pathname.startsWith("/workspace") ? "home" : /^\/(dashboard|login|signup|forgot-password|reset-password|account)/.test(pathname) ? "account" : "tools";

  return (
    <div className="app">
      <header className="app-top">
        <Link href="/" className="brand" aria-label="Readily home">
          <Logo size={26} />
          Readily
        </Link>
      </header>
      <main id="main" className="app-main">
        {children}
      </main>
      <nav className="app-tabs" aria-label="Main">
        <Link href="/" className={tab === "home" ? "on" : undefined} aria-current={tab === "home" ? "page" : undefined}>
          <Home size={22} />
          Home
        </Link>
        <Link href="/tools/" className={tab === "tools" ? "on" : undefined} aria-current={tab === "tools" ? "page" : undefined}>
          <Grid size={22} />
          Tools
        </Link>
        <Link href={session ? "/dashboard/" : "/login/"} className={tab === "account" ? "on" : undefined} aria-current={tab === "account" ? "page" : undefined}>
          <User size={22} />
          Account
        </Link>
      </nav>
    </div>
  );
}
