/**
 * Where the app is and how to move, for code outside React components.
 *
 * The real app uses clean paths (/home, /pay). The offline demo keeps hash paths (/#/home),
 * so its build still works from any folder or static host without a server.
 */
export const HASH_ROUTES = import.meta.env.MODE === "demo";

/**
 * Whether the real bank is behind this page. The demo (also published on GitHub Pages) has
 * only the customer app and the mock bank: no staff console, classic pages or API docs, so
 * links to those are left out.
 */
export const HAS_BACKEND = import.meta.env.MODE !== "demo";

/** The project's source code, linked from the demo in place of the pages it doesn't have. */
export const SOURCE_URL = "https://github.com/MSRishab007/unbeatable-bank";

/** The staff console. The demo carries its own copy, with sample data, in a folder next to it. */
export const STAFF_URL = HAS_BACKEND ? "/classic/#/staff" : "classic/#/staff";

/** The app's current path, e.g. "/pay". */
export const here = (): string => (HASH_ROUTES ? location.hash.slice(1).split("?")[0] || "/" : location.pathname);

/** Go to a path in the app without reloading the page. */
export function go(path: string) {
  if (HASH_ROUTES) { location.hash = path; return; }
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));   // the router listens for this
}

/** A full link to a page of the app, e.g. for a QR code. */
export const appUrl = (path: string): string =>
  HASH_ROUTES ? `${location.origin}${location.pathname}#${path}` : `${location.origin}${path}`;   // the demo may live in a folder

/**
 * Old links and printed QR codes used /#/pay?to=...; keep them working by moving the hash
 * path into the real path before the router starts.
 */
export function upgradeHashLink() {
  if (HASH_ROUTES) return;
  const upgrade = () => {
    if (!location.hash.startsWith("#/")) return false;
    history.replaceState(null, "", location.hash.slice(1));
    return true;
  };
  upgrade();
  // An old link followed while the app is open changes only the hash, so the page doesn't
  // reload: move it into the path and tell the router.
  addEventListener("hashchange", () => { if (upgrade()) dispatchEvent(new PopStateEvent("popstate")); });
}
