// 服务器端自动托管服务的打包配置：复用 src/ 下的任务代码，打成单个 Node ESM 文件
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

export default defineConfig({
  root,
  configFile: false,
  publicDir: false,
  logLevel: "warn",
  resolve: { alias: { "@": path.join(root, "src") } },
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: true,
    target: "node20",
    outDir: path.join(here, "dist"),
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: {
        automation: path.join(here, "src/main.js"),
      },
      output: { format: "es", entryFileNames: "[name].mjs" },
    },
  },
});
