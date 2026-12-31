"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function EditorTabs({ base }: { base: string }) {
  const path = usePathname();
  const on = ["/demos", "/pass", "/pricing", "/options"].find((p) => path.startsWith(base + p)) ?? "";
  return (
    <nav className="tabs" aria-label="Menu">
      <Link className="st" href={base} aria-current={on === "" ? "page" : undefined}>Clients</Link>
      <Link className="st" href={`${base}/demos`} aria-current={on === "/demos" ? "page" : undefined}>Démos</Link>
      <Link className="st" href={`${base}/pass`} aria-current={on === "/pass" ? "page" : undefined}>Pass</Link>
      <Link className="st" href={`${base}/pricing`} aria-current={on === "/pricing" ? "page" : undefined}>Tarifs</Link>
      <Link className="st" href={`${base}/options`} aria-current={on === "/options" ? "page" : undefined}>Options</Link>
    </nav>
  );
}
