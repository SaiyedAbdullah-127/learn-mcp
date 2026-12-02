import { build } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const widgetsDir = path.resolve(__dirname, "../src/widgets");
const distDir = path.resolve(widgetsDir, "dist");

fs.mkdirSync(distDir, { recursive: true });

await build({
  configFile: false,
  root: widgetsDir,
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: distDir,
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(widgetsDir, "inventory-dashboard.html"),
    },
  },
  logLevel: "warn",
});

const html = fs.readFileSync(path.resolve(distDir, "inventory-dashboard.html"), "utf8");
fs.writeFileSync(
  path.resolve(distDir, "inventory-dashboard.ts"),
  `export default ${JSON.stringify(html)};\n`,
);

console.log("Built capstone widgets:", fs.readdirSync(distDir));
