import Link from "next/link";
import { IS_APP } from "@/lib/app";

/** A link to the pricing page on the website. The phone app sells nothing, so it shows nothing there. */
export function PlansLink({ href = "/pricing/", children }: { href?: string; children: React.ReactNode }) {
  if (IS_APP) return null;
  return <Link href={href}>{children}</Link>;
}
