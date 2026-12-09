// Copies the non-TypeScript files the main process loads next to the compiled output.
import { copyFileSync } from "node:fs";

for (const page of ["setup.html", "local-host.html"]) {
  copyFileSync(
    new URL(`../src/${page}`, import.meta.url),
    new URL(`../dist/${page}`, import.meta.url)
  );
}
