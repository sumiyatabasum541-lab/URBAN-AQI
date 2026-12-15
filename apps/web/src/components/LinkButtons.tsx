import { useEffect, useState } from "react";

/** Copy the current URL (or an explicit one) with feedback. */
export function CopyLinkButton({ url, label = "Copy link", className = "btn-ghost" }: { url?: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const target = url ?? window.location.href;
    try {
      await navigator.clipboard.writeText(target);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = target;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
  };
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button className={className} onClick={() => void copy()}>
      {copied ? "Copied" : label}
    </button>
  );
}

export interface CsvRow {
  time: string;
  [key: string]: string | number | null;
}

/** Build a CSV client-side from the rows the page already has and download it. */
export function CsvDownloadButton({
  filename,
  rows,
  className = "btn-ghost",
  label = "Download CSV",
}: {
  filename: string;
  rows: CsvRow[];
  className?: string;
  label?: string;
}) {
  const download = () => {
    if (rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    const esc = (v: string | number | null) => {
      if (v === null || v === undefined) return "";
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };
  return (
    <button className={className} onClick={download} disabled={rows.length === 0}>
      {label}
    </button>
  );
}
