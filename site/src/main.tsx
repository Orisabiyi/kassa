import "@fontsource-variable/archivo";
import "@fontsource-variable/public-sans";
import "@fontsource-variable/jetbrains-mono";
import "./styles/global.css";

import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root");

const basename = import.meta.env.BASE_URL.replace(/\/$/, "");
const app = (
  <StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </StrictMode>
);

if (import.meta.env.DEV) createRoot(container).render(app);
else hydrateRoot(container, app);
