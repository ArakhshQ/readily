import Link from "next/link";

/** Shown in the app on pages that only make sense on the website (plans and billing). */
export function AppOnlyNote() {
  return (
    <div className="wrap app-note">
      <h1>Your plan</h1>
      <p>Your plan, credits and saved files are on your Account page.</p>
      <p>
        <Link href="/dashboard/" className="btn btn-primary">
          Open Account
        </Link>
      </p>
    </div>
  );
}
