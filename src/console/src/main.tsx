import "./index.css";
import { PRODUCT_NAME } from "./config/product";
import { installZteplusBridge } from "./engine/zteplusBridge";
import { reloadIfIdle, watchPageUpdates } from "./engine/pageUpdate";
import { bootLang } from "./i18n/boot";

document.title = PRODUCT_NAME;
installZteplusBridge();

window.addEventListener("vite:preloadError", (event) => {
  if (reloadIfIdle()) event.preventDefault();
});

watchPageUpdates();

// Texts are resolved while modules load, so the app may only be imported once the language is set.
void bootLang().then(() => import("./render"));

if (typeof window !== "undefined" && "serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        console.warn("[main] SW register failed:", err);
      }
    });
  });
}
