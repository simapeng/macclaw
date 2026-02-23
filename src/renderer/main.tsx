import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./browser-dashboard.css";

const root = createRoot(document.getElementById("root")!);
root.render(<App />);
