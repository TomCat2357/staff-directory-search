import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./theme/app.css";
import "./theme/themes.css";
import { applyTheme, readStoredTheme } from "../core/themes.js";
import { purgeLegacyDeviceData } from "./legacyCleanup.js";

// 描画の前に、この端末で選んであるデザイン（テーマ）を <html data-theme> へ反映する（ちらつき防止）。
applyTheme(readStoredTheme());

// 名簿・お気に入りはブラウザに保存しない。以前の版が端末に残した暗号化済みの名簿・設定を起動時に消す。
purgeLegacyDeviceData();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
