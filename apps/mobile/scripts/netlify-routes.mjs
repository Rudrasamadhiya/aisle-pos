// After `expo export -p web`: copy each dynamic-route template (e.g. product/[id].html)
// to a plain name (product/_route.html) that netlify.toml rewrites every id to.
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dist = join(import.meta.dirname, "..", "dist");
for (const [dir, file] of [["product", "[id].html"], ["category", "[slug].html"], ["order", "[id].html"]]) {
  const from = join(dist, dir, file);
  if (!existsSync(from)) throw new Error(`Missing ${dir}/${file}; did the export change?`);
  copyFileSync(from, join(dist, dir, "_route.html"));
}
console.log("Dynamic route templates ready for Netlify.");
