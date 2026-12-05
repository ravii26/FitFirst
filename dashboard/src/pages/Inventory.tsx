import React, { useEffect, useState } from "react";
import {
  CATEGORIES, COLOR_FAMILIES, FIT_TYPES, PATTERNS,
  type BulkImportResult, type FieldIssue, type Product, type ProductCreateInput, type ScanHealth, type ScanResult,
  type UploadResult,
} from "@fitfirst/types";
import { apiFetch, ApiError } from "../lib/api";

const API = "/api";

// The value lists come from `@fitfirst/types` (S7-02), which a backend test
// keeps equal to schema.prisma. Only the display labels live here.
const COLOR_FAMILY_LABELS: Record<string, string> = {
  WHITE:          "White",
  CREAM_IVORY:    "Cream / Ivory",
  LIGHT_PASTELS:  "Light Pastels (Pink, Mint, Lavender)",
  WARM_EARTH:     "Warm Earth (Beige, Camel, Rust)",
  BRIGHT_WARM:    "Bright Warm (Red, Orange, Gold, Yellow)",
  BRIGHT_COOL:    "Bright Cool (Royal Blue, Purple, Magenta)",
  DARK_NEUTRAL:   "Dark Neutral (Navy, Charcoal, Black)",
  JEWEL_TONES:    "Jewel Tones (Teal, Maroon, Burgundy, Mustard)",
  MULTICOLOR:     "Multicolor / Mixed",
};

const FIT_TYPE_LABELS: Record<string, string> = {
  SLIM:                "Slim Fit",
  REGULAR:             "Regular Fit",
  RELAXED_LOOSE:       "Relaxed / Loose",
  FLARED_ANARKALI:     "Flared / Anarkali",
  STRAIGHT_CUT:        "Straight Cut",
  A_LINE:              "A-Line",
  WRAPAROUND:          "Wraparound",
  TAILORED_STRUCTURED: "Tailored / Structured",
};

const PATTERN_LABELS: Record<string, string> = {
  SOLID:        "Solid",
  STRIPES:      "Stripes",
  CHECKS:       "Checks / Plaid",
  FLORAL:       "Floral Print",
  GEOMETRIC:    "Geometric",
  PAISLEY:      "Paisley",
  EMBROIDERED:  "Embroidered / Zari",
  BLOCK_PRINT:  "Hand Block Print",
  ABSTRACT:     "Abstract",
  ANIMAL_PRINT: "Animal Print",
};

const CameraIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
    <circle cx="12" cy="13" r="4"/>
  </svg>
);

const categoryLabel = (c: string) =>
  c.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());

const genderBadge: Record<string, string> = {
  MEN: "badge-blue", WOMEN: "badge-amber", KIDS: "badge-green", UNISEX: "badge-gray",
};


// Attributes the AI tagger fills in, in the order the chips show them.
const AI_ATTRIBUTES = [
  { key: "category", label: "Category" },
  { key: "colorFamily", label: "Color" },
  { key: "pattern", label: "Pattern" },
  { key: "fitType", label: "Fit" },
  { key: "gender", label: "Gender" },
] as const;

// Staff-facing reason AI tagging is off, from the AI service's ai_status; null when it works.
/**
 * Turn a `FieldIssue` path into something a person reads. The bulk importer
 * sends `row.4.category` or `row.4`; a form sends a plain field name.
 */
function labelForIssuePath(path: string): string {
  const parts = path.split(".");
  if (parts[0] === "row") return parts[2] ? `Row ${parts[1]}, ${parts[2]}:` : `Row ${parts[1]}:`;
  return path ? `${path}:` : "";
}

function aiOffReasonFrom(aiStatus: string | undefined, aiError: string | null | undefined): string | null {
  if (aiStatus === "off") return "No AI key is configured (AICREDITS_API_KEY).";
  if (aiStatus === "failed") return `The last AI call failed${aiError ? `: ${aiError}` : "."}`;
  return null;
}

export default function Inventory() {
  const [pageError, setPageError] = useState("");
  const [creating, setCreating] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterGender, setFilterGender] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [editingStock, setEditingStock] = useState<string | null>(null);
  const [stockValue, setStockValue] = useState<number>(0);
  const [savingStock, setSavingStock] = useState(false);
  const [stockError, setStockError] = useState("");
  const [successId, setSuccessId] = useState<string | null>(null);

  // Photo modal state
  const [photoProduct, setPhotoProduct] = useState<Product | null>(null);
  const [photoUrlInput, setPhotoUrlInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // AI Scan state
  const [scanningAI, setScanningAI] = useState(false);
  const [aiConfidence, setAiConfidence] = useState<Record<string, number> | null>(null);
  const [aiEngine, setAiEngine] = useState<string | null>(null);
  const [scanMsg, setScanMsg] = useState<{ type: "success" | "error" | "warning"; text: string } | null>(null);
  // Attributes the AI could not tag with an allowed value; staff must choose them.
  const [aiNeedsReview, setAiNeedsReview] = useState<string[]>([]);
  // Why AI tagging is not working right now, or null when it is (or not yet known).
  const [aiOffReason, setAiOffReason] = useState<string | null>(null);

  const handleAIScanFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanningAI(true);
    setAiConfidence(null);
    setAiNeedsReview([]);
    setAiEngine(null);
    setScanMsg(null);
    try {
      const formData = new FormData();
      formData.append("file", file);

      // 1. Call AI scanner microservice via backend proxy.
      //    An unreachable tagger is a 502 AI_UNAVAILABLE (S7-07, DEC-54), not a
      //    success carrying `error`. It is caught here rather than in the outer
      //    catch so the photo below is still uploaded: staff lose the tags, not
      //    the picture, exactly as before this task.
      let scanData: ScanResult | null = null;
      try {
        scanData = await apiFetch<ScanResult>(`${API}/scan-garment`, {
          method: "POST",
          body: formData,
        });
      } catch (err) {
        if (err instanceof ApiError && err.is("AI_UNAVAILABLE")) {
          setAiOffReason("The AI tagging service is not running.");
          setScanMsg({ type: "error", text: err.message });
        } else {
          throw err;
        }
      }

      if (scanData) {
        const p = scanData.predictions;
        setNewProduct((prev) => ({
          ...prev,
          category: p.category.value,
          gender: p.gender.value,
          colorFamily: p.colorFamily.value,
          fitType: p.fitType.value,
          pattern: p.pattern.value,
        }));

        setAiConfidence({
          category: p.category.confidence,
          gender: p.gender.confidence,
          colorFamily: p.colorFamily.confidence,
          fitType: p.fitType.confidence,
          pattern: p.pattern.confidence,
        });
        setAiEngine(p.category.engine ?? null);

        setAiOffReason(aiOffReasonFrom(p.ai_status, p.ai_error));

        const flagged = AI_ATTRIBUTES.filter((a) => p[a.key]?.needs_review);
        setAiNeedsReview(flagged.map((a) => a.key));

        if (flagged.length > 0) {
          setScanMsg({
            type: "warning",
            text: `The AI could not tag ${flagged.map((a) => a.label.toLowerCase()).join(", ")}. Please choose ${flagged.length === 1 ? "it" : "them"} before saving.`,
          });
        } else if (p.ai_status !== "ok") {
          setScanMsg({
            type: "warning",
            text: "These tags are a rough guess from the photo, not from the AI. Check every field before saving.",
          });
        }
      }

      // 2. Upload image to server for live display
      const uploadData = await apiFetch<UploadResult>(`${API}/upload`, {
        method: "POST",
        body: formData,
      });
      setNewProduct((prev) => ({ ...prev, imageUrl: uploadData.url }));
    } catch (err) {
      setScanMsg({ type: "error", text: "AI scan failed. Please select attributes manually." });
    } finally {
      setScanningAI(false);
    }
  };

  // Add Product modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newProduct, setNewProduct] = useState({
    sku: "",
    name: "",
    category: "KURTA",
    gender: "WOMEN",
    colorFamily: "JEWEL_TONES",
    pattern: "EMBROIDERED",
    fitType: "REGULAR",
    sizeRange: "S, M, L, XL",
    price: 2499,
    stockQty: 10,
    imageUrl: "",
  });

  // CSV Bulk Import state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  // `{ path, message }`, the one validation-error shape (S7-07, DEC-54).
  const [bulkErrors, setBulkErrors] = useState<FieldIssue[]>([]);

  const handleBulkImport = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const file = formData.get("csv-file") as File;
    if (!file || !file.name) {
      setBulkMsg({ type: "error", text: "Please select a valid CSV file." });
      return;
    }

    setBulkImporting(true);
    setBulkMsg(null);
    setBulkErrors([]);

    try {
      const csvText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (event) => resolve(event.target?.result as string || "");
        reader.onerror = (err) => reject(err);
        reader.readAsText(file);
      });

      const data = await apiFetch<BulkImportResult>(`${API}/products/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText }),
      });

      setBulkMsg({
        type: "success",
        text: `Success! Created ${data.createdCount} products, updated ${data.updatedCount} products.`,
      });
      loadProducts();
      setTimeout(() => {
        setShowBulkModal(false);
        setBulkMsg(null);
        setBulkErrors([]);
      }, 2000);
    } catch (err: any) {
      if (err instanceof ApiError && Array.isArray(err.details)) setBulkErrors(err.details as FieldIssue[]);
      setBulkMsg({ type: "error", text: err.message || "Bulk import failed" });
    } finally {
      setBulkImporting(false);
    }
  };

  const downloadCSVTemplate = () => {
    const headers = "sku,name,category,gender,colorFamily,pattern,fitType,sizeRange,price,stockQty,daysInStock,imageUrl\n";
    const sample = "KRT-W-001,Handcrafted Silk Kurta,KURTA,WOMEN,JEWEL_TONES,EMBROIDERED,FLARED_ANARKALI,XS;S;M;L;XL,4500,12,14,https://images.unsplash.com/photo-1610030469983-98e550d6193c\n";
    const blob = new Blob([headers + sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "fitfirst_inventory_template.csv");
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  async function loadProducts() {
    setLoading(true);
    setPageError("");
    try {
      const params = new URLSearchParams();
      if (filterGender) params.set("gender", filterGender);
      if (filterCategory) params.set("category", filterCategory);
      if (search) params.set("search", search);
      // The backend pages lists (DEC-51); this screen still shows one list until Stage 2 adds paging.
      params.set("limit", "500");
      setProducts(await apiFetch<Product[]>(`${API}/products?${params}`));
    } catch (e) { setPageError(e instanceof Error ? e.message : "Could not load products"); } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadProducts(); }, [filterGender, filterCategory]);

  useEffect(() => {
    if (!showAddModal) return;
    let cancelled = false;
    apiFetch<ScanHealth>(`${API}/scan-garment/health`)
      .then((health) => {
        if (cancelled) return;
        // Reaching here means the tagger answered; `ai_status` says whether it
        // can actually tag. Unreachable is a 502 below (S7-07, DEC-54).
        setAiOffReason(aiOffReasonFrom(health.ai_status, health.last_ai_error));
      })
      .catch((err) => {
        if (cancelled) return;
        setAiOffReason(
          err instanceof ApiError && err.is("AI_UNAVAILABLE")
            ? "The AI tagging service is not running."
            : "Could not check the AI tagging service."
        );
      });
    return () => { cancelled = true; };
  }, [showAddModal]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    loadProducts();
  };

  const startEditStock = (p: Product) => {
    setEditingStock(p.id);
    setStockValue(p.stockQty);
    setStockError("");
  };

  const openPhotoModal = (p: Product) => {
    setPhotoProduct(p);
    setPhotoUrlInput(p.imageUrl || "");
  };

  const saveStock = async (id: string) => {
    if (!Number.isInteger(stockValue) || stockValue < 0) { setStockError("Enter a whole number, 0 or more."); return; }
    setSavingStock(true); setStockError("");
    try {
      await apiFetch(`${API}/products/${id}/stock`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stockQty: stockValue }) });
      setEditingStock(null); setSuccessId(id); setTimeout(() => setSuccessId(null), 2000); await loadProducts();
    } catch (e) { setStockError(e instanceof Error ? e.message : "Could not save stock"); }
    finally { setSavingStock(false); }
  };
  const deactivate = async (id: string) => {
    if (!confirm("Mark this product as inactive? It won't appear in recommendations.")) return;
    try { await apiFetch(`${API}/products/${id}`, { method: "DELETE" }); await loadProducts(); }
    catch (e) { setPageError(e instanceof Error ? e.message : "Could not deactivate product"); }
  };

  // Upload Photo handler
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !photoProduct) return;

    setUploading(true);
    setUploadMsg(null);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const data = await apiFetch<UploadResult>(`${API}/upload`, {
        method: "POST",
        body: formData,
      });
      setPhotoUrlInput(data.url);
      setUploadMsg({ type: "success", text: "Photo uploaded successfully!" });
    } catch (err: any) {
      setUploadMsg({ type: "error", text: err.message || "Failed to upload photo" });
    } finally {
      setUploading(false);
    }
  };

  const saveProductPhoto = async () => {
    if (!photoProduct) return;
    try {
      await apiFetch(`${API}/products/${photoProduct.id}/image`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: photoUrlInput }),
      });
      setPhotoProduct(null);
      setPhotoUrlInput("");
      setUploadMsg(null);
      loadProducts();
    } catch (err) {
      alert("Failed to save product image.");
    }
  };

  // Create Product handler
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const sizes = newProduct.sizeRange.split(",").map((s) => s.trim()).filter(Boolean);
      // Typed against the shared schema the backend validates with (S7-02).
      // The form keeps free text, so the selects' values are cast to the lists they come from.
      const product: ProductCreateInput = {
        ...newProduct,
        category: newProduct.category as ProductCreateInput["category"],
        gender: newProduct.gender as ProductCreateInput["gender"],
        colorFamily: newProduct.colorFamily as ProductCreateInput["colorFamily"],
        pattern: newProduct.pattern as ProductCreateInput["pattern"],
        fitType: newProduct.fitType as ProductCreateInput["fitType"],
        price: Number(newProduct.price),
        stockQty: Number(newProduct.stockQty),
        sizeRange: sizes,
        aiTagged: aiConfidence !== null,
        aiEngine: aiEngine ?? undefined,
        aiConfidence: aiConfidence ?? undefined,
      };
      // apiFetch throws an ApiError carrying the server's message on any failure.
      await apiFetch(`${API}/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(product),
      });

      setShowAddModal(false);
      setAiConfidence(null);
      setAiNeedsReview([]);
      setAiEngine(null);
      setScanMsg(null);
      loadProducts();
    } catch (err: any) {
      alert(err.message);
    } finally { setCreating(false); }
  };

  const filtered = products.filter((p) =>
    search === "" || p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase())
  );

  const slowStockCount = products.filter((p) => p.daysInStock > 60 && p.isActive).length;

  return (
    <div className="fade-in">
      {pageError && <div role="alert" className="alert alert-error">{pageError} <button className="btn btn-secondary" onClick={loadProducts}>Retry</button></div>}
      <div className="page-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
        <div>
          <h1 className="page-title">Showroom Catalog & Garment Inventory</h1>
          <p className="page-subtitle">
            {filtered.length} curated pieces &bull; Live inventory sync &bull; AI vision auto-tagging
          </p>
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <button
            className="btn btn-secondary"
            onClick={() => setShowBulkModal(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            📂 Bulk Import CSV
          </button>
          <button
            className="btn btn-primary"
            onClick={() => setShowAddModal(true)}
          >
            + Add Showroom Piece
          </button>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="atelier-toolbar" style={{ background: "var(--atelier-surface)", padding: "14px 18px", borderRadius: "var(--radius-md)", border: "1px solid var(--atelier-hairline)" }}>
        <form id="inventory-search-form" onSubmit={handleSearch} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", width: "100%" }}>
          <div style={{ flex: "1 1 240px", position: "relative" }}>
            <input
              id="inv-search"
              type="text"
              placeholder="Search by piece title, color, or SKU…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: "100%", background: "var(--atelier-surface-sub)", borderColor: "var(--atelier-hairline)" }}
            />
          </div>
          <div style={{ flex: "0 1 160px" }}>
            <select id="inv-gender" value={filterGender} onChange={(e) => setFilterGender(e.target.value)} style={{ background: "var(--atelier-surface-sub)", borderColor: "var(--atelier-hairline)" }}>
              <option value="">All Departments</option>
              <option value="MEN">Men's Collection</option>
              <option value="WOMEN">Women's Collection</option>
              <option value="KIDS">Junior Collection</option>
              <option value="UNISEX">Unisex / Universal</option>
            </select>
          </div>
          <div style={{ flex: "0 1 200px" }}>
            <select id="inv-category" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} style={{ background: "var(--atelier-surface-sub)", borderColor: "var(--atelier-hairline)" }}>
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
          </div>
          <button id="inv-search-btn" type="submit" className="btn btn-secondary btn-sm">Filter</button>
        </form>
      </div>

      {/* Slow-moving stock alert */}
      {slowStockCount > 0 && (
        <div style={{ padding: "12px 18px", borderRadius: "var(--radius-sm)", background: "var(--atelier-brass-ghost)", border: "1px solid var(--atelier-brass-line)", color: "var(--atelier-brass-light)", marginBottom: 20, fontSize: 13, display: "flex", alignItems: "center", gap: 10 }}>
          <span>⏳</span>
          <span><strong>{slowStockCount} pieces</strong> have been in showroom inventory over 60 days. The recommendation engine automatically applies aging priority to surface them to matching shoppers.</span>
        </div>
      )}

      {loading ? (
        <div className="loading-center"><div className="loading-spinner" /></div>
      ) : (
        <div className="table-wrap">
          <table id="inventory-table">
            <thead>
              <tr>
                <th style={{ width: 60 }}>Photo</th>
                <th>SKU</th>
                <th>Name</th>
                <th>Category</th>
                <th>Gender</th>
                <th>Color</th>
                <th>Fit</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Days In</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} style={{ opacity: p.isActive ? 1 : 0.4 }}>
                  <td>
                    <div
                      onClick={() => openPhotoModal(p)}
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 8,
                        background: "var(--bg-elevated)",
                        overflow: "hidden",
                        border: "1px solid var(--border)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                      title="Click to update photo"
                    >
                      {p.imageUrl ? (
                        <img src={p.imageUrl} alt={p.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      ) : (
                        <CameraIcon />
                      )}
                    </div>
                  </td>
                  <td className="monospace">{p.sku}</td>
                  <td className="primary">{p.name}</td>
                  <td>{categoryLabel(p.category)}</td>
                  <td><span className={`badge ${genderBadge[p.gender] ?? "badge-gray"}`}>{p.gender}</span></td>
                  <td style={{ fontSize: 12 }}>{COLOR_FAMILY_LABELS[p.colorFamily] ?? p.colorFamily.replace(/_/g, " ")}</td>
                  <td style={{ fontSize: 12 }}>{FIT_TYPE_LABELS[p.fitType] ?? p.fitType.replace(/_/g, " ")}</td>
                  <td style={{ fontWeight: 600, color: "var(--accent)" }}>{"₹" + p.price.toLocaleString("en-IN")}</td>
                  <td>
                    {editingStock === p.id ? (
                      <div>
                        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            aria-label={`Stock for ${p.name}`}
                            aria-invalid={stockError ? true : undefined}
                            aria-describedby={stockError ? `stock-error-${p.id}` : undefined}
                            value={Number.isNaN(stockValue) ? "" : stockValue}
                            onChange={(e) => { setStockValue(e.target.value === "" ? NaN : Number(e.target.value)); setStockError(""); }}
                            style={{ width: 60, padding: "4px 8px", fontSize: 13 }}
                          />
                          <button className="btn btn-primary btn-sm" onClick={() => saveStock(p.id)} disabled={savingStock}>Save</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => { setEditingStock(null); setStockError(""); }}>Cancel</button>
                        </div>
                        {stockError && <div id={`stock-error-${p.id}`} role="alert" style={{ color: "var(--danger)", fontSize: 12, marginTop: 4, maxWidth: 220 }}>{stockError}</div>}
                      </div>
                    ) : (
                      <span
                        style={{
                          color: p.stockQty === 0 ? "var(--danger)" : p.stockQty <= 3 ? "var(--warning)" : "var(--text-primary)",
                          fontWeight: 600,
                        }}
                      >
                        {successId === p.id ? <span style={{ color: "var(--success)" }}>Saved</span> : p.stockQty}
                      </span>
                    )}
                  </td>
                  <td>
                    <span style={{
                      color: p.daysInStock > 60 ? "var(--warning)" : p.daysInStock > 30 ? "var(--text-primary)" : "var(--text-muted)",
                      fontWeight: p.daysInStock > 60 ? 600 : 400,
                    }}>
                      {p.daysInStock}d
                    </span>
                  </td>
                  <td>
                    {p.isActive ? (
                      <span className="badge badge-green">Active</span>
                    ) : (
                      <span className="badge badge-gray">Inactive</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6 }}>
                      {p.isActive && (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => openPhotoModal(p)}
                        >
                          Photo
                        </button>
                      )}
                      {p.isActive && (
                        <button
                          id={`edit-stock-${p.sku}`}
                          className="btn btn-secondary btn-sm"
                          onClick={() => startEditStock(p)}
                        >
                          Stock
                        </button>
                      )}
                      {p.isActive && (
                        <button
                          id={`deactivate-${p.sku}`}
                          className="btn btn-danger btn-sm"
                          onClick={() => deactivate(p.id)}
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="empty-state" style={{ padding: 40, textAlign: "center" }}>
              <h3>No products found</h3>
              <p>Adjust your search filters or click "Add New SKU" above.</p>
            </div>
          )}
        </div>
      )}

      {/* Upload / Update Photo Modal */}
      {photoProduct && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 20
        }}>
          <div className="card" style={{ width: "100%", maxWidth: 480, background: "var(--bg-card)", border: "1px solid var(--border-accent)" }}>
            <h3 style={{ fontSize: 18, fontFamily: "var(--font-display)", marginBottom: 8, color: "var(--text-primary)" }}>
              Upload Garment Photo — {photoProduct.name}
            </h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 20 }}>
              SKU: <span className="monospace">{photoProduct.sku}</span> &bull; Photos appear live in customer kiosk recommendations.
            </p>

            <div style={{
              width: "100%", height: 180, borderRadius: 12, background: "var(--bg-elevated)",
              border: "1px dashed var(--border)", marginBottom: 20, display: "flex",
              alignItems: "center", justifyContent: "center", overflow: "hidden", position: "relative"
            }}>
              {photoUrlInput ? (
                <img src={photoUrlInput} alt="Preview" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              ) : (
                <div style={{ textAlign: "center", color: "var(--text-muted)" }}>
                  <CameraIcon />
                  <div style={{ fontSize: 13, marginTop: 8 }}>No photo attached yet</div>
                </div>
              )}
            </div>

            {uploadMsg && (
              <div style={{
                padding: "8px 12px", borderRadius: 8, fontSize: 12, marginBottom: 16,
                background: uploadMsg.type === "success" ? "var(--success-dim)" : "var(--danger-dim)",
                color: uploadMsg.type === "success" ? "var(--success)" : "var(--danger)"
              }}>
                {uploadMsg.text}
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label>Option 1: Upload File from Device</label>
              <input
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                disabled={uploading}
                style={{ padding: "8px" }}
              />
              {uploading && <span style={{ fontSize: 12, color: "var(--accent)" }}>Uploading file…</span>}
            </div>

            <div className="form-group" style={{ marginBottom: 24 }}>
              <label>Option 2: Paste Image Web URL</label>
              <input
                type="text"
                placeholder="https://images.unsplash.com/..."
                value={photoUrlInput}
                onChange={(e) => setPhotoUrlInput(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => { setPhotoProduct(null); setUploadMsg(null); }}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={saveProductPhoto}>
                Save Photo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Product Modal */}
      {showAddModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 20
        }}>
          <div className="card" style={{ width: "100%", maxWidth: 640, background: "var(--bg-card)", border: "1px solid var(--border-accent)", maxHeight: "90vh", overflowY: "auto" }}>
            <h3 style={{ fontSize: 20, fontFamily: "var(--font-display)", marginBottom: 6, color: "var(--text-primary)" }}>
              Add New SKU to Inventory
            </h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>
              New garments immediately enter the scoring pool for kiosk recommendations.
            </p>

            {/* AI Vision Scanner Banner */}
            <div style={{
              padding: "14px 16px",
              borderRadius: "var(--radius-md)",
              background: "var(--brass-dim)",
              border: "1px solid var(--brass-border)",
              marginBottom: 20,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <div>
                  <strong style={{ color: "var(--accent-light)", fontSize: 13, display: "block" }}>AI Garment Auto-Tagger</strong>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    Upload photo to auto-classify category, color, fit & pattern
                  </span>
                </div>
                <label className="btn btn-primary btn-sm" style={{ cursor: "pointer", whiteSpace: "nowrap" }}>
                  {scanningAI ? "Scanning AI…" : "Upload & Scan with AI"}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAIScanFile}
                    disabled={scanningAI}
                    style={{ display: "none" }}
                  />
                </label>
              </div>

              {aiOffReason && (
                <div role="alert" style={{
                  fontSize: 12, marginTop: 10, padding: "8px 10px", borderRadius: "var(--radius-md)",
                  border: "1px solid var(--danger)", color: "var(--danger)",
                }}>
                  <strong>AI off.</strong> {aiOffReason} Scans will only guess from the photo, so check every field.
                </div>
              )}

              {aiConfidence && (
                <div style={{ fontSize: 11, color: "var(--success)", display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10, paddingTop: 8, borderTop: "1px dashed var(--line-strong)" }}>
                  {AI_ATTRIBUTES.map((a) =>
                    aiNeedsReview.includes(a.key) ? (
                      <span key={a.key} style={{ color: "var(--accent-light)" }}>⚠ {a.label}: needs review</span>
                    ) : (
                      <span key={a.key}>✓ {a.label} ({(aiConfidence[a.key] * 100).toFixed(0)}%)</span>
                    )
                  )}
                </div>
              )}

              {scanMsg && (
                <div style={{
                  fontSize: 11, marginTop: 10, paddingTop: 8, borderTop: "1px dashed var(--line-strong)",
                  color: scanMsg.type === "error" ? "var(--danger)" : scanMsg.type === "warning" ? "var(--accent-light)" : "var(--success)",
                }}>
                  {scanMsg.type === "error" ? "⚠ " : scanMsg.type === "warning" ? "ℹ " : "✓ "}{scanMsg.text}
                </div>
              )}
            </div>

            <form onSubmit={handleCreateProduct}>
              <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="form-group">
                  <label>SKU Code</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. W-KRT-010"
                    value={newProduct.sku}
                    onChange={(e) => setNewProduct({ ...newProduct, sku: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label>Garment Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Royal Silk Anarkali Suit"
                    value={newProduct.name}
                    onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label>Category</label>
                  <select
                    required
                    value={newProduct.category}
                    onChange={(e) => setNewProduct({ ...newProduct, category: e.target.value })}
                  >
                    {newProduct.category === "" && <option value="" disabled>Needs review: choose</option>}
                    {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Department / Gender</label>
                  <select
                    required
                    value={newProduct.gender}
                    onChange={(e) => setNewProduct({ ...newProduct, gender: e.target.value })}
                  >
                    {newProduct.gender === "" && <option value="" disabled>Needs review: choose</option>}
                    <option value="WOMEN">Women</option>
                    <option value="MEN">Men</option>
                    <option value="KIDS">Kids</option>
                    <option value="UNISEX">Unisex</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Color Family</label>
                  <select
                    required
                    value={newProduct.colorFamily}
                    onChange={(e) => setNewProduct({ ...newProduct, colorFamily: e.target.value })}
                  >
                    {newProduct.colorFamily === "" && <option value="" disabled>Needs review: choose</option>}
                    {COLOR_FAMILIES.map((c) => <option key={c} value={c}>{COLOR_FAMILY_LABELS[c] ?? c}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Fit Type</label>
                  <select
                    required
                    value={newProduct.fitType}
                    onChange={(e) => setNewProduct({ ...newProduct, fitType: e.target.value })}
                  >
                    {newProduct.fitType === "" && <option value="" disabled>Needs review: choose</option>}
                    {FIT_TYPES.map((f) => <option key={f} value={f}>{FIT_TYPE_LABELS[f] ?? f}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Pattern / Work</label>
                  <select
                    required
                    value={newProduct.pattern}
                    onChange={(e) => setNewProduct({ ...newProduct, pattern: e.target.value })}
                  >
                    {newProduct.pattern === "" && <option value="" disabled>Needs review: choose</option>}
                    {PATTERNS.map((p) => <option key={p} value={p}>{PATTERN_LABELS[p] ?? p}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Available Sizes (comma separated)</label>
                  <input
                    type="text"
                    required
                    placeholder="S, M, L, XL"
                    value={newProduct.sizeRange}
                    onChange={(e) => setNewProduct({ ...newProduct, sizeRange: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label>Price (INR / {"₹"})</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={newProduct.price}
                    onChange={(e) => setNewProduct({ ...newProduct, price: Number(e.target.value) })}
                  />
                </div>
                <div className="form-group">
                  <label>Initial Stock Quantity</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={newProduct.stockQty}
                    onChange={(e) => setNewProduct({ ...newProduct, stockQty: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginTop: 16 }}>
                <label>Photo URL (Optional)</label>
                <input
                  type="text"
                  placeholder="https://..."
                  value={newProduct.imageUrl}
                  onChange={(e) => setNewProduct({ ...newProduct, imageUrl: e.target.value })}
                />
              </div>

              <div style={{ display: "flex", gap: 12, justifyContent: "flex-end", marginTop: 24 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? "Saving…" : "Create SKU"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Bulk Import Modal */}
      {showBulkModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 20
        }}>
          <div className="card" style={{ width: "100%", maxWidth: 520, background: "var(--bg-card)", border: "1px solid var(--border-accent)", padding: 28 }}>
            <h3 style={{ fontSize: 20, fontFamily: "var(--font-display)", marginBottom: 6, color: "var(--text-primary)" }}>
              Bulk Import Garment Catalog
            </h3>
            <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 20 }}>
              Upload a comma-separated CSV file containing your inventory items. This will create new items or update existing SKUs in bulk.
            </p>

            <div style={{
              background: "var(--bg-hover)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-sm)",
              padding: "12px 16px",
              fontSize: 12.5,
              color: "var(--text-secondary)",
              lineHeight: 1.5,
              marginBottom: 20,
            }}>
              <strong>Format Requirements:</strong>
              <ul style={{ paddingLeft: 20, marginTop: 4, textAlign: "left" }}>
                <li>Required Headers: <code>sku, name, category, gender, colorFamily, pattern, fitType, sizeRange, price, stockQty</code></li>
                <li>Size Range arrays must be separated by semicolons (e.g., <code>XS;S;M;L;XL</code>).</li>
                <li>Fields like category, gender, color, fit, and pattern must match system enums.</li>
              </ul>
              <button
                type="button"
                onClick={downloadCSVTemplate}
                style={{
                  background: "transparent", border: "none", color: "var(--text-accent)",
                  padding: 0, marginTop: 8, fontSize: 12, cursor: "pointer", fontWeight: 600,
                  textDecoration: "underline", display: "block"
                }}
              >
                📥 Download sample CSV template &rarr;
              </button>
            </div>

            <form onSubmit={handleBulkImport}>
              <div className="form-group" style={{ marginBottom: 20 }}>
                <label style={{ fontSize: 12, color: "var(--text-primary)" }}>Select CSV file</label>
                <input
                  type="file"
                  name="csv-file"
                  accept=".csv"
                  required
                  style={{
                    background: "var(--bg-hover)", color: "var(--text-primary)",
                    border: "1px solid var(--border)", cursor: "pointer", padding: "8px 12px"
                  }}
                />
              </div>

              {bulkMsg && (
                <div style={{
                  fontSize: 13, padding: "10px 14px", borderRadius: "var(--radius-sm)", marginBottom: 16,
                  background: bulkMsg.type === "error" ? "rgba(158, 50, 36, 0.08)" : "rgba(54, 101, 56, 0.08)",
                  border: "1.5px solid " + (bulkMsg.type === "error" ? "var(--danger)" : "var(--success)"),
                  color: bulkMsg.type === "error" ? "var(--danger)" : "var(--success)",
                  lineHeight: 1.4,
                  textAlign: "left"
                }}>
                  {bulkMsg.text}
                </div>
              )}

              {bulkErrors.length > 0 && (
                <div style={{
                  maxHeight: 120, overflowY: "auto", fontSize: 11.5, background: "rgba(10,9,8,0.5)",
                  padding: "10px 14px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)",
                  color: "var(--danger)", marginBottom: 20, textAlign: "left", display: "flex", flexDirection: "column", gap: 4
                }}>
                  <strong>CSV Parsing Errors ({bulkErrors.length}):</strong>
                  {bulkErrors.map((issue, i) => (
                    <span key={i}>&bull; <strong>{labelForIssuePath(issue.path)}</strong> {issue.message}</span>
                  ))}
                </div>
              )}

              <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { setShowBulkModal(false); setBulkMsg(null); setBulkErrors([]); }}
                  disabled={bulkImporting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={bulkImporting}
                >
                  {bulkImporting ? "Processing CSV..." : "Process Bulk Upload"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
