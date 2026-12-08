// Copies the non-TypeScript files the main process loads next to the compiled output.
import { copyFileSync } from "node:fs";

copyFileSync(
  new URL("../src/setup.html", import.meta.url),
  new URL("../dist/setup.html", import.meta.url)
);
