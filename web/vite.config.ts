import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

// The app is served by the gateway from services/gateway/static, next to the classic UI in
// static/classic. `npm run build` writes there; `npm run dev` proxies /api to a local gateway.
// `--mode demo` (npm run demo, demo:build) is the offline demo: it bundles the mock bank and
// writes to web/demo-dist with relative paths, so it never touches the gateway's files.
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Demo only. The page's title and description for link previews (WhatsApp, LinkedIn, Slack).
const PREVIEW = `
    <meta name="description" content="A sample bank where every payment passes six checks before money moves. Try payments, deposits and the fraud desk with sample data.">
    <meta property="og:type" content="website">
    <meta property="og:title" content="Unbeatable Bank: demo">
    <meta property="og:description" content="Every payment passes six checks before money moves. Try it with sample data: no sign-up, nothing real.">
    <meta property="og:image" content="https://msrishab007.github.io/unbeatable-bank/og.png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta name="twitter:card" content="summary_large_image">`;

/**
 * Demo only. Adds the staff console to the demo: copies the classic console next to the app
 * and loads the staff mock (src/mocks/staff.ts, built as its own entry) before it, in place
 * of its own script tag; staff.ts starts the console once the stand-in API is ready.
 */
function demoExtras(): Plugin {
  return {
    name: "demo-extras",
    transformIndexHtml: (html) => html.replace("</title>", `</title>${PREVIEW}`),
    closeBundle() {
      cpSync(here("./demo/og.png"), here("./demo-dist/og.png"));     // the link-preview picture
      const out = here("./demo-dist/classic");
      cpSync(here("../services/gateway/static/classic"), out, { recursive: true });
      const index = readFileSync(`${out}/index.html`, "utf8");
      if (!index.includes('<script src="app.js"></script>')) throw new Error("classic/index.html no longer loads app.js the expected way");
      writeFileSync(`${out}/index.html`, index.replace('<script src="app.js"></script>', '<script type="module" src="demo-staff.js"></script>'));
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "demo" ? [demoExtras()] : [])],
  base: mode === "demo" ? "./" : "/",
  // Demo mode turns the mock bank on (the same switch as running with VITE_MOCK=1).
  define: mode === "demo" ? { "import.meta.env.VITE_MOCK": JSON.stringify("1") } : {},
  resolve: { alias: { "@": here("./src") } },
  build: {
    outDir: mode === "demo" ? "demo-dist" : "../services/gateway/static",
    emptyOutDir: mode === "demo",          // static/classic and static/vendor live there too
    assetsDir: "assets",
    assetsInlineLimit: 0,        // the CSP allows fonts and images only from this origin, not data: URIs
    chunkSizeWarningLimit: 900,
    minify: process.env.NOMINIFY ? false : "esbuild",
    ...(mode === "demo" && {
      rollupOptions: {
        input: { index: here("./index.html"), staff: here("./src/mocks/staff.ts") },
        output: { entryFileNames: (c: { name: string }) => (c.name === "staff" ? "classic/demo-staff.js" : "assets/[name]-[hash].js") },
      },
    }),
  },
  server: { proxy: { "/api": "http://localhost:8080", "/classic": "http://localhost:8080" } },
}));
