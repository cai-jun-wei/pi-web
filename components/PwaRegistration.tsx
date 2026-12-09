"use client";

import { useEffect } from "react";

let developmentCleanup: Promise<void> | undefined;

async function clearDevelopmentCache() {
  const isPiWorker = (worker: ServiceWorker | null) => {
    if (!worker) return false;
    const url = new URL(worker.scriptURL);
    return url.origin === window.location.origin && url.pathname === "/sw.js";
  };
  const controlled = isPiWorker(navigator.serviceWorker.controller);
  const registrations = await navigator.serviceWorker.getRegistrations();
  const removed = await Promise.all(
    registrations
      .filter((registration) =>
        [registration.active, registration.waiting, registration.installing].some(isPiWorker),
      )
      .map((registration) => registration.unregister()),
  );
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("pi-web-")).map((key) => caches.delete(key)));
  }
  // Unregistering leaves the current document controlled until it navigates.
  if (controlled && removed.some(Boolean)) window.location.reload();
}

export function PwaRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      // A production worker can cache dev chunks across server restarts.
      developmentCleanup ??= clearDevelopmentCache().catch((error: unknown) => {
        console.error("Failed to clear the Pi Web development cache:", error);
      });
      return;
    }

    const register = () => {
      const appVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? "dev";
      const scriptUrl = `/sw.js?v=${encodeURIComponent(appVersion)}`;

      void navigator.serviceWorker.register(scriptUrl, {
        scope: "/",
        updateViaCache: "none",
      }).catch((error: unknown) => {
        console.error("Failed to register the Pi Web service worker:", error);
      });
    };

    if (document.readyState === "complete") {
      register();
      return;
    }

    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
