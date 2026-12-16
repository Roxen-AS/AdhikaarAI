import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import "./index.css";

const root = createRoot(document.getElementById("root")!);

// The native bundle is served from capacitor://localhost (iOS) or
// https://localhost (Android), while the API lives on the deployed domain.
// Keep browser behavior same-origin and rewrite only app API requests on
// native builds.
function nativeApiOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash) {
      return url.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function configureNativeFetch(apiOrigin: string) {
  const platformFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL;
    try {
      url = new URL(input instanceof Request ? input.url : input.toString(), window.location.href);
    } catch {
      return platformFetch(input, init);
    }
    if (url.protocol !== window.location.protocol || url.host !== window.location.host
      || url.username || url.password || !url.pathname.startsWith("/api/")) {
      return platformFetch(input, init);
    }

    const apiUrl = `${apiOrigin}${url.pathname}${url.search}`;
    const request = input instanceof Request
      ? new Request(apiUrl, input)
      : apiUrl;
    // Native API calls are cross-origin from capacitor://localhost or
    // https://localhost. Fetch defaults to same-origin credentials, so force
    // the session cookie for API calls only. Signed object-storage URLs remain
    // untouched by the same-origin and path checks above.
    return platformFetch(request, { ...init, credentials: "include" });
  };
}

if (Capacitor.isNativePlatform()) {
  const apiOrigin = nativeApiOrigin(import.meta.env.VITE_API_BASE_URL);
  if (apiOrigin) {
    configureNativeFetch(apiOrigin);
    root.render(<App />);
  } else {
    root.render(
      <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <section className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
          <h1 className="text-xl font-semibold text-primary">Adhikaar.AI</h1>
          <p role="alert" className="text-sm text-muted-foreground">This mobile build is missing a valid service address. Install a current version of the app or contact support.</p>
        </section>
      </main>,
    );
  }
} else {
  root.render(<App />);
}
