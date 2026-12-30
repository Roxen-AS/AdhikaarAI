import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

function safeError(error: unknown) {
  const category = error instanceof Error ? "Error" : "UnknownError";
  // Drivers can include submitted values in messages, stacks, and nested causes.
  // Keep only documented PostgreSQL or Node-style error codes.
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth += 1) {
    const code = "code" in current ? current.code : undefined;
    if (typeof code === "string" && /^(?:[0-9A-Z]{5}|E[A-Z_]{3,29}|ERR_[A-Z_]{3,32})$/.test(code)) {
      return { category, code };
    }
    current = current.cause;
  }
  return { category };
}

export const logger = pino({
  hooks: {
    logMethod(args, method) {
      const [details, ...rest] = args;
      if (details instanceof Error) {
        method.apply(this, [{ err: safeError(details) }, ...rest]);
      } else if (details && typeof details === "object" && "err" in details) {
        method.apply(this, [{ ...details, err: safeError(details.err) }, ...rest]);
      } else {
        method.apply(this, args);
      }
    },
  },
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
