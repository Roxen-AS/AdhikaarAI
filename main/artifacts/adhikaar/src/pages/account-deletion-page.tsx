import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { legalContact } from "@/lib/legal-contact";

export default function AccountDeletionPage() {
  const { user } = useAuth();

  return (
    <main className="min-h-screen bg-background px-5 py-10 text-foreground">
      <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-card p-6 sm:p-8">
        <h1 className="text-2xl font-bold">Delete your Adhikaar.AI account</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Open Account &amp; privacy, find Delete account, and confirm with your password. Deletion removes your account, conversations, messages, uploaded profile photos, and other associated data from the active service. Backups and legally required records may be kept for their applicable retention periods.
        </p>
        <Button asChild>
          <Link href={user ? "/account" : "/auth?next=account"}>
            {user ? "Open Account & privacy" : "Sign in to delete your account"}
          </Link>
        </Button>
        <p className="text-sm leading-6 text-muted-foreground">
          If you cannot sign in or need help completing deletion, email{" "}
          <a className="text-primary underline" href={`mailto:${legalContact.privacyEmail}`}>{legalContact.privacyEmail}</a>{" "}
          from your account address. Include your account email and request, and keep your password and verification codes private.
        </p>
      </section>
    </main>
  );
}
