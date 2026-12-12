import { HashRouter, Routes, Route } from "react-router-dom";
import { StaffDataProvider } from "./state/StaffDataProvider.jsx";
import AppHeader from "../features/app-shell/AppHeader.jsx";
import NoticeDialog from "../features/app-shell/NoticeDialog.jsx";
import SearchPage from "../features/search/SearchPage.jsx";
import SettingsPage from "../features/settings/SettingsPage.jsx";

function AppShell() {
  return (
    <div className="adb-app">
      <AppHeader />
      <NoticeDialog />
      <Routes>
        <Route path="/" element={<SearchPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </div>
  );
}

export default function App() {
  return (
    <StaffDataProvider>
      <HashRouter>
        <AppShell />
      </HashRouter>
    </StaffDataProvider>
  );
}
