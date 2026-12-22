"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function EditorTabs({ base }: { base: string }) {
  const pricing = usePathname().startsWith(`${base}/pricing`);
  return (
    <nav className="tabs" aria-label="Menu">
      <Link className="st" href={base} aria-current={pricing ? undefined : "page"}>Clients</Link>
      <Link className="st" href={`${base}/pricing`} aria-current={pricing ? "page" : undefined}>Tarifs</Link>
    </nav>
  );
}
