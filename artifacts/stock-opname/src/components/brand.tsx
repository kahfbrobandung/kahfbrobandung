// Identitas visual Stocku: tanda (kotak berisi garis barcode) + nama.
// Satu tempat untuk logo, supaya Login, Beranda, dan halaman lain selalu seragam.

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/** Tanda Stocku: kotak hijau dengan garis barcode; satu garis kuning menandai item yang dipindai. */
export function BrandMark({ size = 40, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Stocku"
      className={className}
    >
      <rect width="64" height="64" rx="16" fill="#148168" />
      <rect x="14" y="16" width="5" height="32" rx="1.5" fill="#fff" />
      <rect x="23" y="16" width="3" height="32" rx="1.5" fill="#fff" />
      <rect x="30" y="16" width="7" height="32" rx="1.5" fill="#f5a524" />
      <rect x="41" y="16" width="3" height="32" rx="1.5" fill="#fff" />
      <rect x="48" y="16" width="3" height="32" rx="1.5" fill="#fff" />
    </svg>
  );
}

interface BrandProps {
  /** Warna nama: "light" untuk latar gelap/hijau, "dark" untuk latar terang. */
  tone?: "light" | "dark";
  size?: number;
}

/** Tanda + nama "Stocku". */
export function Brand({ tone = "dark", size = 36 }: BrandProps) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark size={size} />
      <span
        className={
          "font-extrabold tracking-tight leading-none " +
          (tone === "light" ? "text-white" : "text-sky-800 dark:text-sky-200")
        }
        style={{ fontSize: size * 0.72 }}
      >
        Stocku
      </span>
    </span>
  );
}
