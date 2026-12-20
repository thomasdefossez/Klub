import Link from "next/link";
export function Logo({ href }: { href: string }) {
  return (
    <Link className="logo" href={href}>
      Klubo <b>✦</b>
    </Link>
  );
}
