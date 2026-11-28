import { build } from "esbuild";
import { fileURLToPath } from "node:url";
await Promise.all([build({
  entryPoints: [fileURLToPath(new URL("./home.jsx", import.meta.url))],
  outfile: fileURLToPath(new URL("./app.js", import.meta.url)),
  bundle: true, minify: true, jsx: "automatic", format: "iife", platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
}),build({entryPoints:[fileURLToPath(new URL("./ascii-preview.jsx",import.meta.url))],outfile:fileURLToPath(new URL("./ascii-preview.js",import.meta.url)),bundle:true,minify:true,jsx:"automatic",format:"iife",platform:"browser",define:{"process.env.NODE_ENV":'"production"'}}),build({entryPoints:[fileURLToPath(new URL("./charts-preview.jsx",import.meta.url))],outfile:fileURLToPath(new URL("./charts-preview.js",import.meta.url)),bundle:true,minify:true,jsx:"automatic",format:"iife",platform:"browser",define:{"process.env.NODE_ENV":'"production"'}})]);
console.log("Home pronta: docs/retro-home/index.html");
