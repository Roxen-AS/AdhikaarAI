import { readRazorpayPlans, matchesRazorpayPlan } from "../artifacts/api-server/src/lib/razorpay-billing.ts";

async function checkPlans() {
  const key = process.env.RAZORPAY_KEY_ID?.trim();
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!key?.startsWith("rzp_test_") || !secret) {
    throw new Error("Set a Razorpay test-mode key ID and secret.");
  }

  const plans = readRazorpayPlans(process.env);

  const headers = { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") };
  for (const plan of plans) {
    const id = plan.id;
    const tier = plan.role.toUpperCase() + "_" + plan.tier.toUpperCase();
    const response = await fetch("https://api.razorpay.com/v1/plans/" + id, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(tier + ": Razorpay returned HTTP " + response.status + ".");
    }

    const remotePlan = await response.json().catch(() => null);
    if (!matchesRazorpayPlan(plan, remotePlan)) {
      throw new Error(tier + ": the plan did not match the expected ID, monthly schedule, currency, and amount.");
    }
    console.log(tier + ": monthly INR plan matched.");
  }
  console.log("All four Razorpay test plans matched.");
}

try {
  await checkPlans();
} catch (error) {
  // Fetch errors may include request details. Report only our own validation messages.
  console.error(error instanceof TypeError || error instanceof DOMException
    ? "Could not complete the Razorpay read-only request."
    : error.message);
  process.exitCode = 1;
}

