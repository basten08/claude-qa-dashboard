import { C } from "../theme";

// Bar chart minimal, hand-rolled (tanpa library) — satu hue per chart untuk job
// magnitude/status sesuai data-viz guideline: bar tumbuh dari baseline kiri, ujung
// membulat, nilai dilabel di ujung bar (bukan di dalam), tidak ada legend box karena
// tiap chart cuma satu seri (warnanya konsisten, identitas datang dari label baris).
export default function MiniBarChart({ rows, height = 20 }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {rows.map((r) => (
        <div key={r.label} style={{ display: "flex", alignItems: "center", gap: 10 }} title={`${r.label}: ${r.value}`}>
          <div style={{ width: 172, flexShrink: 0, fontSize: 12, color: C.textMid, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 4 }}>
            {r.icon ? <span>{r.icon}</span> : null}{r.label}
          </div>
          <div style={{ flex: 1, background: C.bgInput, borderRadius: 6, height }}>
            <div style={{
              width: Math.max(3, Math.round((r.value / max) * 100)) + "%",
              height: "100%",
              background: r.color,
              borderRadius: "2px 6px 6px 2px",
              transition: "width 0.3s ease",
            }} />
          </div>
          <div style={{ width: 32, textAlign: "right", flexShrink: 0, fontSize: 12, fontWeight: 700, color: C.textDark, fontVariantNumeric: "tabular-nums" }}>{r.value}</div>
        </div>
      ))}
    </div>
  );
}
