import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import mdx from "@mdx-js/rollup";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import rehypeSlug from "rehype-slug";
import rehypeShiki from "@shikijs/rehype";

// DOCS_BASE is set by the GitHub Pages workflow from the Pages base path.
// The local default matches a project site served from /kassa/.
export default defineConfig({
  base: process.env.DOCS_BASE || "/kassa",
  plugins: [
    {
      enforce: "pre",
      ...mdx({
        providerImportSource: "@mdx-js/react",
        remarkPlugins: [remarkFrontmatter, remarkGfm],
        rehypePlugins: [
          rehypeSlug,
          [
            rehypeShiki,
            {
              themes: { light: "github-light", dark: "github-dark" },
              defaultColor: false,
              lazy: true,
            },
          ],
        ],
      }),
    },
    react(),
  ],
  build: {
    outDir: "dist",
    target: "es2022",
  },
  ssr: {
    noExternal: ["@mdx-js/react", "@phosphor-icons/react"],
  },
});
