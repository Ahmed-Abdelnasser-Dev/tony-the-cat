import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/figtree";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import "./components/ui/ui.css";
import "./components/frame/frame.css";
import "./components/cat/cat.css";
import "./components/panes.css";
import "./components/browser/browser.css";
import "./components/dialogs/dialogs.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
