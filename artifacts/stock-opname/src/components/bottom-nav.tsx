import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { BarChart3, ClipboardCheck, Crown, Home } from "lucide-react";

// Menu utama di bagian bawah layar: mudah dijangkau jempol saat HP dipegang satu tangan.
const ITEMS = [
  { href: "/", label: "Beranda", Icon: Home },
  { href: "/operasional", label: "Operasional", Icon: ClipboardCheck },
  { href: "/dashboard", label: "Laporan", Icon: BarChart3 },
  { href: "/subscription", label: "Langganan", Icon: Crown },
] as const;

/** Sembunyikan menu saat keyboard terbuka agar tidak menutupi kolom isian. */
function useTyping() {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const isField = (el: EventTarget | null) =>
      el instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
    const onIn = (e: FocusEvent) => {
      window.clearTimeout(timer);
      setTyping(isField(e.target));
    };
    // iPhone: keyboard butuh waktu untuk turun. Jika menu dimunculkan terlalu cepat,
    // posisinya bisa tertahan di tengah layar. Tunggu dulu, lalu paksa layar dihitung ulang.
    const onOut = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { scrollX, scrollY } = window;
        window.scrollTo(scrollX, scrollY > 0 ? scrollY - 1 : scrollY + 1);
        window.scrollTo(scrollX, scrollY);
        setTyping(false);
      }, 350);
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);
  return typing;
}

export function BottomNav() {
  const [location] = useLocation();
  const typing = useTyping();
  if (typing) return null;

  // Hanya 40% area aman iPhone yang dipakai: cukup menjauhi indikator Home tanpa ruang kosong.
  return (
    <nav
      aria-label="Menu utama"
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center border-t border-sky-100 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
      style={{ paddingBottom: "max(4px, calc(env(safe-area-inset-bottom) * 0.4))" }}
    >
      <ul className="m-0 flex w-full max-w-md list-none p-0">
        {ITEMS.map(({ href, label, Icon }) => {
          const active = href === "/" ? location === "/" : location.startsWith(href);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={
                  "flex flex-col items-center gap-0.5 pt-1.5 pb-1 text-[11px] font-semibold transition-colors " +
                  (active
                    ? "text-sky-700 dark:text-sky-300"
                    : "text-slate-500 hover:text-sky-700 dark:text-slate-400")
                }
              >
                <span
                  className={
                    "flex h-7 w-14 items-center justify-center rounded-full transition-colors " +
                    (active ? "bg-sky-100 dark:bg-sky-900/40" : "")
                  }
                >
                  <Icon size={20} strokeWidth={active ? 2.4 : 2} />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
