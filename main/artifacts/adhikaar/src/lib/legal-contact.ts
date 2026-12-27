import { contactEmailLink } from "@workspace/api-zod";
export { contactEmailLink };

/** Public operator and contact details are supplied when building the web or native UI. */
const configuredSupport = import.meta.env.VITE_LEGAL_SUPPORT_EMAIL?.trim() ?? "";
export const legalContact = {
  brandName: "Adhikaar.AI",
  operatorName: import.meta.env.VITE_LEGAL_OPERATOR_NAME?.trim() || "[Legal entity / proprietor name to be added]",
  registeredAddress: import.meta.env.VITE_LEGAL_REGISTERED_ADDRESS?.trim() || "[Registered office address to be added]",
  supportEmail: contactEmailLink(configuredSupport) ? configuredSupport : "akashsarangi.official@gmail.com",
  supportPhone: import.meta.env.VITE_LEGAL_SUPPORT_PHONE?.trim() || "[Customer-care telephone number to be added]",
  grievanceOfficerName: import.meta.env.VITE_LEGAL_GRIEVANCE_OFFICER?.trim() || "[Appointed Grievance Officer name to be added]",
  grievanceEmail: import.meta.env.VITE_LEGAL_GRIEVANCE_EMAIL?.trim() || "grievance@adhikaar.example",
  grievancePhone: import.meta.env.VITE_LEGAL_GRIEVANCE_PHONE?.trim() || "[Grievance officer telephone number to be added]",
  privacyEmail: import.meta.env.VITE_LEGAL_PRIVACY_EMAIL?.trim() || "privacy@adhikaar.example",
  lastUpdated: "9 December 2026",
} as const;

export const privacyRequestEmail = contactEmailLink(legalContact.privacyEmail) ? legalContact.privacyEmail : legalContact.supportEmail;

export const hasSupportContact = Boolean(
  contactEmailLink(legalContact.supportEmail) || contactEmailLink(legalContact.grievanceEmail),
);
