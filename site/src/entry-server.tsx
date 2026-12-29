import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import App from "./App";

const basename = import.meta.env.BASE_URL.replace(/\/$/, "");

export function render(url: string): string {
  return renderToString(
    <StrictMode>
      <StaticRouter location={`${basename}${url === "/" ? "" : url}`} basename={basename}>
        <App />
      </StaticRouter>
    </StrictMode>,
  );
}
