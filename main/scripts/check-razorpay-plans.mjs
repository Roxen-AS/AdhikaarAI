const tiers = ["CITIZEN_PRO", "CITIZEN_MAX", "LAWYER_PRO", "LAWYER_MAX"];

async function checkPlans() {
  const key = process.env.RAZORPAY_KEY_ID?.trim();
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!key?.startsWith("rzp_test_") || !secret) {
    throw new Error("Set a Razorpay test-mode key ID and secret.");
  }

  const plans = tiers.map(tier => {
    const id = process.env["RAZORPAY_" + tier + "_PLAN_ID"]?.trim();
    const amountText = process.env["RAZORPAY_" + tier + "_AMOUNT_PAISE"]?.trim();
    const amount = Number(amountText);
    if (!/^plan_[A-Za-z0-9]+$/.test(id ?? "") || !/^\d+$/.test(amountText ?? "")
      || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error("Set a valid plan ID and positive integer amount in paise for " + tier + ".");
    }
    return { tier, id, amount };
  });
  if (new Set(plans.map(({ id }) => id)).size !== plans.length) {
    throw new Error("Use a distinct Razorpay plan ID for each tier.");
  }

  const headers = { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") };
  for (const { tier, id, amount } of plans) {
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

    const plan = await response.json().catch(() => null);
    if (plan?.id !== id || plan.entity !== "plan" || plan.period !== "monthly"
      || plan.interval !== 1 || plan.item?.currency !== "INR" || plan.item?.amount !== amount) {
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

