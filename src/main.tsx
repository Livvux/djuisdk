import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import App from "./App";
import { registerAgentTools } from "./agent";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

const unregister = registerAgentTools();
if (import.meta.hot) import.meta.hot.dispose(unregister);
