import type { Metadata } from "next";
import { Suspense } from "react";
import { BillingWelcome } from "@/components/BillingWelcome";
import { AppOnlyNote } from "@/components/app/AppOnlyNote";
import { IS_APP } from "@/lib/app";

export const metadata: Metadata = {
  title: "Welcome to Your Plan",
  robots: { index: false },
  alternates: { canonical: "/billing/" },
};

export default function Billing() {
  if (IS_APP) return <AppOnlyNote />;
  return (
    <Suspense fallback={<div className="wrap billing-welcome" />}>
      <BillingWelcome />
    </Suspense>
  );
}
