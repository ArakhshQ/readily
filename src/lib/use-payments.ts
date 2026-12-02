"use client";

import { useEffect, useState } from "react";
import { paymentsEnabled } from "./billing";

// "test" while Stripe is in sandbox mode: the buy buttons only show for someone who opens
// /pricing/?testpay=1, and the server only lets the emails in STRIPE_TEST_EMAILS check out.
const paymentsTest = process.env.NEXT_PUBLIC_PAYMENTS_ENABLED === "test";

/** Whether to show buy buttons (always with payments on; in test mode only after ?testpay=1). */
export function usePaymentsEnabled(): boolean {
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (!paymentsTest) return;
    try {
      if (new URLSearchParams(location.search).get("testpay") === "1") sessionStorage.setItem("readily-testpay", "1");
      setTesting(sessionStorage.getItem("readily-testpay") === "1");
    } catch {
      setTesting(new URLSearchParams(location.search).get("testpay") === "1");
    }
  }, []);
  return paymentsEnabled || testing;
}
