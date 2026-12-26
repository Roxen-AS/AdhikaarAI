import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { contactEmailLink, legalContact } from "@/lib/legal-contact";

export default function AccountDeletionPage() {
  const { user } = useAuth();
  const deletionEmail = contactEmailLink(legalContact.privacyEmail) ? legalContact.privacyEmail : legalContact.supportEmail;
  const deletionLink = contactEmailLink(deletionEmail);

  return (
    <main className="min-h-screen bg-background px-5 py-10 text-foreground">
      <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-card p-6 sm:p-8">
        <h1 className="text-2xl font-bold">Delete your Adhikaar.AI account</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Open Account &amp; privacy, find Delete account, enter your password and type DELETE to confirm. This action is permanent. Deletion removes your account, conversations, messages, uploaded profile photos, and other associated data from the active service. Backups and legally required records may be kept for their applicable retention periods.
        </p>
        <Button asChild>
          <Link href={user ? "/account" : "/auth?next=account"}>
            {user ? "Open Account & privacy" : "Sign in to delete your account"}
          </Link>
        </Button>
        <p className="text-sm leading-6 text-muted-foreground">
          Cancel any active paid plan first. If your wallet has a balance or your account has checkout or payment records, contact{" "}
          <Link className="text-primary underline" href="/support">Support</Link> for a review before deletion.
        </p>
        {!user && (
          <p className="text-sm leading-6 text-muted-foreground">
            Can’t sign in? <Link className="text-primary underline" href="/auth?action=request-password-reset">Request a password reset</Link>
            {" "}or check <Link className="text-primary underline" href="/support">Support &amp; Contact</Link> for help.
          </p>
        )}
        {deletionLink && (
          <p className="text-sm leading-6 text-muted-foreground">
            To request account deletion by email, contact{" "}
            <a className="text-primary underline" href={deletionLink + "?subject=Account%20deletion%20request"}>{deletionEmail}</a>{" "}
            from your account address. Leave out passwords, verification codes, identity documents and case details.
          </p>
        )}
      </section>
    </main>
  );
}
