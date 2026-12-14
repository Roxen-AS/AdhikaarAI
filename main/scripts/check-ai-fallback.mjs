const { AI_FALLBACK_BASE_URL, AI_FALLBACK_API_KEY, AI_FALLBACK_MODEL } = process.env;

async function checkFallback() {
  if (!AI_FALLBACK_BASE_URL?.trim() || !AI_FALLBACK_API_KEY?.trim() || !AI_FALLBACK_MODEL?.trim()) {
    throw new Error("Set AI_FALLBACK_BASE_URL, AI_FALLBACK_API_KEY, and AI_FALLBACK_MODEL.");
  }
  const endpoint = new URL(AI_FALLBACK_BASE_URL);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !(endpoint.protocol === "https:" || (endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1"))) {
    throw new Error("Use an HTTPS model API base URL, or loopback HTTP for a local test.");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, "") + "/chat/completions";
  const body = JSON.stringify({
    model: AI_FALLBACK_MODEL.trim(),
    messages: [{ role: "user", content: "This is a synthetic connectivity test. Reply with the word ready." }],
    max_tokens: 64,
    stream: true,
  });
  const request = (apiKey) => fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body,
    signal: AbortSignal.timeout(25_000),
  });

  const anonymous = await request();
  const denied = anonymous.status === 401 || anonymous.status === 403;
  await anonymous.body?.cancel();
  if (!denied) throw new Error(`Fallback must reject requests without an API key. Received HTTP ${anonymous.status}.`);

  const response = await request(AI_FALLBACK_API_KEY.trim());
  if (!response.ok) throw new Error(`Fallback endpoint returned HTTP ${response.status}.`);
  if (!response.body || !/^text\/event-stream\b/i.test(response.headers.get("content-type") ?? "")) {
    throw new Error("Fallback endpoint did not return an event stream.");
  }

  let buffer = "";
  let sawContent = false;
  let stopped = false;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    if (buffer.length > 65_536) throw new Error("Fallback returned an oversized event.");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      let event;
      try {
        event = JSON.parse(payload);
      } catch {
        throw new Error("Fallback returned invalid event data.");
      }
      if (event?.error) throw new Error("Fallback returned a provider error event.");
      const choice = event?.choices?.[0];
      if (typeof choice?.delta?.content === "string" && choice.delta.content.trim()) sawContent = true;
      if (choice?.finish_reason === "stop") stopped = true;
    }
  }
  if (!sawContent || !stopped) throw new Error("Fallback did not finish a nonempty answer with finish_reason=stop.");
  console.log("Fallback authenticated and completed a synthetic streaming answer.");
}

try {
  await checkFallback();
} catch (error) {
  // Never print fetch causes, invalid URL inputs, credentials, or provider bodies.
  const safeMessage = error instanceof TypeError || error instanceof DOMException
    ? "Could not connect to the fallback or finish reading its stream."
    : error.message;
  console.error(safeMessage);
  process.exitCode = 1;
}
