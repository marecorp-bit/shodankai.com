"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, className = "btn", confirm, name, value }:
  { children: React.ReactNode; pending?: string; className?: string; confirm?: string; name?: string; value?: string }) {
  const { pending: p } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={p} name={name} value={value}
      onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {p ? <><span className="spinner" />{pending ?? "実行中…"}</> : children}
    </button>
  );
}
