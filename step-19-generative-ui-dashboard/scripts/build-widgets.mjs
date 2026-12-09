import { build } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const widgetsDir = path.resolve(__dirname, "../src/widgets");
const distDir = path.resolve(widgetsDir, "dist");

const entries = ["orders-table.html","sales-chart.html","order-form.html","sales-dashboard.html"];

fs.mkdirSync(distDir, { recursive: true });

for (const entry of entries) {
  await build({
    configFile: false,
    root: widgetsDir,
    plugins: [react(), viteSingleFile()],
    build: {
      outDir: distDir,
      emptyOutDir: false,
      rollupOptions: {
        input: path.resolve(widgetsDir, entry),
      },
    },
    logLevel: "warn",
  });

  const baseName = entry.replace(/\.html$/, "");
  const html = fs.readFileSync(path.resolve(distDir, entry), "utf8");
  fs.writeFileSync(
    path.resolve(distDir, `${baseName}.ts`),
    `export default ${JSON.stringify(html)};\n`,
    "utf8",
  );
}

console.log("Built widgets:", fs.readdirSync(distDir));
