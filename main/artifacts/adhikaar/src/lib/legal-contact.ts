/** Public operator and contact details are supplied when building the web or native UI. */
export const legalContact = {
  brandName: "Adhikaar.AI",
  operatorName: import.meta.env.VITE_LEGAL_OPERATOR_NAME?.trim() || "[Legal entity / proprietor name to be added]",
  registeredAddress: import.meta.env.VITE_LEGAL_REGISTERED_ADDRESS?.trim() || "[Registered office address to be added]",
  supportEmail: import.meta.env.VITE_LEGAL_SUPPORT_EMAIL?.trim() || "support@adhikaar.example",
  supportPhone: import.meta.env.VITE_LEGAL_SUPPORT_PHONE?.trim() || "[Customer-care telephone number to be added]",
  grievanceOfficerName: import.meta.env.VITE_LEGAL_GRIEVANCE_OFFICER?.trim() || "[Appointed Grievance Officer name to be added]",
  grievanceEmail: import.meta.env.VITE_LEGAL_GRIEVANCE_EMAIL?.trim() || "grievance@adhikaar.example",
  grievancePhone: import.meta.env.VITE_LEGAL_GRIEVANCE_PHONE?.trim() || "[Grievance officer telephone number to be added]",
  privacyEmail: import.meta.env.VITE_LEGAL_PRIVACY_EMAIL?.trim() || "privacy@adhikaar.example",
  lastUpdated: "9 December 2026",
} as const;

export function contactEmailLink(address: string): string | undefined {
  if (!/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address)
    || /\.(?:example|invalid|test|localhost)$/i.test(address)
    || /@(?:[^@]+\.)?example\.(?:com|net|org)$/i.test(address)) {
    return undefined;
  }
  const [local, domain] = address.split("@");
  return `mailto:${encodeURIComponent(local)}@${domain}`;
}

export const hasSupportContact = Boolean(
  contactEmailLink(legalContact.supportEmail) || contactEmailLink(legalContact.grievanceEmail),
);
