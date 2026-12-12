import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { useStaffData } from "../../app/state/StaffDataProvider.jsx";
import { formatSourceUpdatedLabel } from "../../core/scheduleLabel.js";
import { readIconUrl } from "../../services/gasClient.js";
import { iconImageCandidates } from "../../core/iconUrl.js";

export default function AppHeader() {
  // 名簿の元になった指定スプレッドシートの更新日時（起動情報）。
  const { sheetInfo } = useStaffData();
  const sourceUpdatedLabel = formatSourceUpdatedLabel(sheetInfo.sheetUpdatedAt);

  // 管理者がスクリプトプロパティ ADB_ICON_URL で指定したアイコン。候補（ドライブの URL は埋め込める形式が先）を順に試し、
  // 未設定・どれも読み込めないときは出さない。
  const [iconUrls, setIconUrls] = useState(() => iconImageCandidates(readIconUrl()));
  const iconUrl = iconUrls[0];

  return (
    <header className="adb-header">
      <div className="adb-row" style={{ gap: 8, alignItems: "baseline" }}>
        {iconUrl && (
          <img
            src={iconUrl}
            alt=""
            height={28}
            style={{ width: "auto", maxWidth: 96, alignSelf: "center" }}
            referrerPolicy="no-referrer"
            onError={() => setIconUrls((urls) => urls.slice(1))}
          />
        )}
        <Link to="/" className="adb-header-title">
          職員情報検索
        </Link>
        <span className="adb-header-muted">
          名簿の更新日時: {sourceUpdatedLabel}
        </span>
      </div>
      <div className="adb-row">
        <NavLink to="/settings" className="adb-btn adb-btn-sm">
          設定
        </NavLink>
      </div>
    </header>
  );
}
