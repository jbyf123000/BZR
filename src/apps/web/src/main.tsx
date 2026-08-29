import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app";
import { applyColorTheme, getColorTheme } from "./lib/theme";
import "./styles/global.css";

applyColorTheme(getColorTheme());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
