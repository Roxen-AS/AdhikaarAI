import { fetchRazorpayPaidPeriod, readRazorpayPlans } from "../artifacts/api-server/src/lib/razorpay-billing.ts";

try {
  const [role, tier, subscriptionId] = process.argv.slice(2);
  const plan = readRazorpayPlans(process.env).find(item => item.role === role && item.tier === tier);
  if (!plan || !subscriptionId) throw new Error("Usage: node scripts/check-razorpay-subscription.mjs <citizen|lawyer> <pro|max|ultra> <sub_id>");
  const period = await fetchRazorpayPaidPeriod(plan, subscriptionId, process.env);
  if (!period) throw new Error("No currently valid, fully paid and unrefunded monthly period was verified.");
  console.log("Verified test-mode subscription billing period through " + period.endsAt.toISOString() + ".");
} catch (error) {
  console.error(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError
    ? "Could not complete the Razorpay read-only request."
    : error.message);
  process.exitCode = 1;
}
