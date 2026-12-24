"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Search, Upload } from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB

function parseCsvPreview(text: string): { headers: string[]; rows: string[][] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const split = (line: string) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  return {
    headers: split(lines[0]),
    rows: lines.slice(1).map(split),
  };
}

export function AdminInventoryPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [restaurants, setRestaurants] = useState<{ id: string; name: string }[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRest, setSelectedRest] = useState("");
  const [search, setSearch] = useState("");

  // CSV Import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResult, setImportResult] = useState<{
    applied: number;
    failed: { row: number; dish_id: string; reason: string }[];
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const token = getStoredToken();
    try {
      const qs = new URLSearchParams({ limit: "300" });
      if (selectedRest) qs.set("restaurant_id", selectedRest);
      const res = await fetch(`${API_BASE}/api/inventory?${qs.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const d = await res.json();
        setItems(d.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedRest]);

  useEffect(() => {
    const token = getStoredToken();
    fetch(`${API_BASE}/api/admin/restaurants`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.json() : { restaurants: [] }))
      .then((d) => setRestaurants(d.restaurants || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredItems = useMemo(() => {
    if (!search.trim()) return items;
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) =>
        (i.dish_name || "").toLowerCase().includes(q) ||
        (i.dish_id || "").toLowerCase().includes(q)
    );
  }, [items, search]);

  const handleFile = async (file: File | null) => {
    setImportResult(null);
    setImportError("");
    if (!file) {
      setCsvFile(null);
      setPreview(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setImportError("Please select a valid .csv file.");
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setImportError("CSV file exceeds the 5 MB size limit.");
      return;
    }
    const text = await file.text();
    const parsed = parseCsvPreview(text);
    if (!parsed.headers.includes("dish_id")) {
      setImportError("CSV is missing required 'dish_id' header column.");
      return;
    }
    setCsvFile(file);
    setPreview(parsed);
  };

  const handleImportSubmit = async () => {
    if (!csvFile) return;
    setImporting(true);
    setImportError("");
    setImportResult(null);
    try {
      const token = getStoredToken();
      const fd = new FormData();
      fd.append("file", csvFile);
      const res = await fetch(`${API_BASE}/api/inventory/import-csv`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setImportError(d.detail || `Import failed (HTTP ${res.status}).`);
        return;
      }
      const data = await res.json();
      setImportResult(data);
      onToast(`CSV import complete: ${data.applied} applied, ${data.failed?.length || 0} failed.`);
      setCsvFile(null);
      setPreview(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadData();
    } catch {
      setImportError("Network error while importing CSV.");
    } finally {
      setImporting(false);
    }
  };

  const downloadExport = async (restaurantId?: string) => {
    const token = getStoredToken();
    const qs = restaurantId ? `?restaurant_id=${encodeURIComponent(restaurantId)}` : "";
    const res = await fetch(`${API_BASE}/api/inventory/export${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      onToast("Could not export inventory CSV.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = restaurantId ? `twiggy_inventory_${restaurantId}.csv` : "twiggy_inventory_all.csv";
    a.click();
    URL.revokeObjectURL(url);
    onToast("Inventory CSV downloaded.");
  };

  const downloadSample = () => {
    const sample = "dish_id,available_quantity,is_available\nD0001,25,true\nD0002,0,false\n";
    const blob = new Blob([sample], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "twiggy_inventory_sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleAvailability = async (d: any) => {
    const token = getStoredToken();
    const res = await fetch(`${API_BASE}/api/admin/inventory/${encodeURIComponent(d.dish_id)}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ is_available: !d.is_available }),
    });
    if (res.ok) {
      onToast(`${d.dish_name} availability updated.`);
      loadData();
    }
  };

  return (
    <div className="space-y-6">
      {/* CSV Export & Import Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* EXPORT */}
        <section className="rounded-3xl border border-line bg-white p-5 shadow-soft">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-accent-soft text-brand">
              <Download className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Export Inventory CSV</h2>
              <p className="text-[11px] text-ink-muted">
                Download live stock, thresholds, prices & availability.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <select
              value={selectedRest}
              onChange={(e) => setSelectedRest(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
            >
              <option value="">All Restaurants</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>{r.id} — {r.name}</option>
              ))}
            </select>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => downloadExport()}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                <Download className="h-3.5 w-3.5 text-brand-accent" />
                Export All
              </button>
              {selectedRest && (
                <button
                  onClick={() => downloadExport(selectedRest)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-accent-soft/60 px-4 py-2 text-xs font-semibold text-brand"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export {selectedRest}
                </button>
              )}
              <button
                onClick={downloadSample}
                className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold text-ink hover:border-brand/40"
              >
                Sample CSV
              </button>
            </div>
          </div>
        </section>

        {/* IMPORT */}
        <section className="rounded-3xl border border-line bg-white p-5 shadow-soft">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent">
              <Upload className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Import Inventory CSV</h2>
              <p className="text-[11px] text-ink-muted">
                Required header: <code>dish_id</code> (optional: <code>available_quantity</code>, <code>is_available</code>). Max 5 MB.
              </p>
            </div>
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFile(e.dataTransfer.files?.[0] || null);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "mt-4 cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center text-xs transition",
              dragOver ? "border-brand bg-brand-accent-soft/40" : "border-line bg-cream/30 hover:border-brand/40"
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0] || null)}
            />
            <Upload className="mx-auto h-5 w-5 text-brand" />
            <p className="mt-1.5 font-semibold text-ink">
              {csvFile ? csvFile.name : "Drag & drop CSV here, or click to browse"}
            </p>
            {preview && (
              <p className="mt-0.5 text-[11px] text-ink-muted">
                {preview.rows.length} row(s) detected · Columns: {preview.headers.join(", ")}
              </p>
            )}
          </div>

          {importError && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {preview && preview.rows.length > 0 && (
            <div className="mt-3 space-y-2.5">
              <div className="max-h-36 overflow-auto rounded-xl border border-line">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-cream/70 text-ink-muted">
                    <tr>
                      {preview.headers.map((h) => (
                        <th key={h} className="px-2.5 py-1.5 font-semibold">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.rows.slice(0, 8).map((row, idx) => (
                      <tr key={idx}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="px-2.5 py-1 font-mono">{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={handleImportSubmit}
                className="w-full rounded-full bg-brand py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {importing ? "Importing..." : `Confirm & Import ${preview.rows.length} Row(s)`}
              </button>
            </div>
          )}

          {importResult && (
            <div className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
              <p className="flex items-center gap-1.5 font-bold text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Applied: {importResult.applied} · Failed: {importResult.failed.length}
              </p>
              {importResult.failed.length > 0 && (
                <ul className="mt-1.5 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5 text-[11px] text-red-800">
                  {importResult.failed.map((f, i) => (
                    <li key={i}>Row {f.row} ({f.dish_id || "—"}): {f.reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Live Inventory Table */}
      <div className="space-y-3">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter inventory by dish name or ID..."
            className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-brand"
          />
        </div>

        <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-cream/60 text-ink-muted">
              <tr>
                <th className="px-4 py-3">Dish</th>
                <th className="px-4 py-3">Restaurant</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-muted">Loading inventory...</td></tr>
              ) : filteredItems.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-muted">No matching dishes.</td></tr>
              ) : (
                filteredItems.slice(0, 60).map((d) => (
                  <tr key={d.dish_id}>
                    <td className="px-4 py-3 font-semibold text-ink">{d.dish_name} <span className="font-mono text-[10px] text-ink-muted">({d.dish_id})</span></td>
                    <td className="px-4 py-3 font-mono text-ink-muted">{d.restaurant_id}</td>
                    <td className="px-4 py-3">{formatINR(d.price)}</td>
                    <td className="px-4 py-3">{d.available_quantity === null ? "Untracked" : d.available_quantity}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => toggleAvailability(d)}
                        className={cn(
                          "rounded-full px-3 py-1 text-[10px] font-bold",
                          d.is_available ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                        )}
                      >
                        {d.status.replaceAll("_", " ")}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
