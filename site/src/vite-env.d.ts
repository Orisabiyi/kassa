/// <reference types="vite/client" />

// The Vite config reads DOCS_BASE from the shell. The site does not use other Node globals.
declare const process: { env: Record<string, string | undefined> };
