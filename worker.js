function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers });
}

function parseCSV(text) {
  const rows = [];
  let row = [], value = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(value.trim()); value = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(value.trim());
      if (row.some(cell => cell !== "")) rows.push(row);
      row = []; value = "";
    } else value += ch;
  }
  row.push(value.trim());
  if (row.some(cell => cell !== "")) rows.push(row);
  if (rows.length < 2) throw new Error("CSV में Header और कम से कम एक Product होना चाहिए");
  const headers = rows[0].map(h => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  return rows.slice(1).map(cells => {
    const item = {};
    headers.forEach((header, index) => { if (header) item[header] = cells[index] ?? ""; });
    return item;
  });
}

function cleanProduct(input) {
  const p = { ...input };
  const aliases = {
    product_name: ["name"],
    product_url: ["product_link", "original_product_url", "source_url"],
    profit_link: ["affiliate_link", "affiliate_url", "profit_url"],
    price_text: ["price"],
    price_value: ["offer_price", "current_price"],
    original_price_value: ["mrp", "original_price"],
    discount_text: ["discount"],
    review_count: ["reviews_count"]
  };
  for (const [key, names] of Object.entries(aliases)) {
    if (p[key] === undefined || p[key] === "") {
      for (const alias of names) {
        if (p[alias] !== undefined && p[alias] !== "") { p[key] = p[alias]; break; }
      }
    }
  }

  for (const key of Object.keys(p)) {
    if (typeof p[key] === "string") p[key] = p[key].trim();
  }

  p.product_name = String(p.product_name || "").trim();
  p.product_url = String(p.product_url || "").trim();
  p.profit_link = String(p.profit_link || "").trim();
  p.image_url = String(p.image_url || "").trim();
  p.category = String(p.category || "").trim();
  p.affiliate_platform = String(p.affiliate_platform || p.platform || "").trim();
  p.product_type = String(p.product_type || "Physical").trim();

  if (!p.product_name) throw new Error("Product Name जरूरी है");
  if (!p.profit_link) throw new Error("EarnKaro Profit Link जरूरी है");
  if (!/^https?:\/\//i.test(p.profit_link)) throw new Error("Profit Link सही URL नहीं है");
  if (!p.image_url || !/^https?:\/\//i.test(p.image_url)) throw new Error("सही Image URL जरूरी है");
  if (!p.price_text && (p.price_value === undefined || p.price_value === null || p.price_value === "")) {
    throw new Error("Price जरूरी है");
  }
  if (!p.category) throw new Error("Category जरूरी है");
  if (!p.affiliate_platform) throw new Error("Product Platform जरूरी है");

  // Existing D1 schema has product_url NOT NULL. When the original retailer
  // URL is unavailable, store the affiliate URL there for compatibility.
  if (!p.product_url) p.product_url = p.profit_link;

  for (const key of ["price_value", "original_price_value", "rating", "review_count", "reviews_count", "is_active"]) {
    if (p[key] !== undefined && p[key] !== "") {
      const n = Number(p[key]);
      if (!Number.isFinite(n)) throw new Error("गलत numeric value: " + key);
      p[key] = n;
    } else if (p[key] === "") p[key] = null;
  }
  p.is_active = p.is_active ?? 1;
  return p;
}

async function productTableColumns(db) {
  const info = await db.prepare("PRAGMA table_info(products)").all();
  return new Set((info.results || []).map(c => c.name));
}

function toDatabaseRow(p, columns) {
  const row = {
    product_uid: p.product_uid || p.product_id || null,
    product_name: p.product_name,
    brand: p.brand || null,
    category: p.category || null,
    subcategory: p.subcategory || null,
    product_type: p.product_type || "Physical",
    affiliate_platform: p.affiliate_platform || p.platform || null,
    sku: p.sku || null,
    media_type: p.media_type || null,
    product_url: p.product_url || p.profit_link,
    profit_link: p.profit_link,
    profit_url: p.profit_link,
    image_url: p.image_url || null,
    video_url: p.video_url || null,
    image_size: p.image_size || null,
    price_text: p.price_text || null,
    price_value: p.price_value ?? null,
    original_price_value: p.original_price_value ?? null,
    discount_text: p.discount_text || null,
    price: p.price_value ?? null,
    offer_price: p.price_value ?? null,
    mrp: p.original_price_value ?? null,
    discount: p.discount_text || null,
    rating: p.rating ?? null,
    review_count: p.review_count ?? p.reviews_count ?? null,
    reviews_count: p.review_count ?? p.reviews_count ?? null,
    is_active: p.is_active
  };
  return Object.fromEntries(Object.entries(row).filter(([key, value]) =>
    columns.has(key) && value !== undefined
  ));
}

async function findExistingProduct(db, p, columns) {
  const platform = p.affiliate_platform || null;
  const checks = [];
  if (p.product_uid && columns.has("product_uid")) checks.push(["product_uid", p.product_uid]);
  if (p.profit_link && columns.has("profit_link")) checks.push(["profit_link", p.profit_link]);
  if (p.profit_link && columns.has("profit_url")) checks.push(["profit_url", p.profit_link]);
  if (p.product_url && columns.has("product_url")) checks.push(["product_url", p.product_url]);

  for (const [column, value] of checks) {
    let sql = `SELECT id FROM products WHERE ${column} = ?`;
    const args = [value];
    // Affiliate short links are unique identifiers; match across platform labels
    // so old rows labelled EarnKaro can be updated rather than duplicated.
    sql += " LIMIT 1";
    const found = await db.prepare(sql).bind(...args).first();
    if (found) return found;
  }
  return null;
}

async function saveProduct(db, p, columns) {
  const row = toDatabaseRow(p, columns);
  if (!columns.has("product_url")) throw new Error("D1 में product_url कॉलम नहीं मिला");
  if (!row.product_url) row.product_url = p.profit_link;
  const existing = await findExistingProduct(db, p, columns);

  if (existing) {
    const updates = Object.entries(row).filter(([key, value]) =>
      key !== "id" && value !== null && value !== "" && key !== "created_at"
    );
    if (columns.has("updated_at")) updates.push(["updated_at", new Date().toISOString()]);
    if (updates.length) {
      const setSql = updates.map(([key]) => `${key} = ?`).join(", ");
      await db.prepare(`UPDATE products SET ${setSql} WHERE id = ?`)
        .bind(...updates.map(([, value]) => value), existing.id).run();
    }
    return { id: existing.id, action: "updated" };
  }

  const keys = Object.keys(row);
  const marks = keys.map(() => "?").join(", ");
  const result = await db.prepare(
    `INSERT INTO products (${keys.join(", ")}) VALUES (${marks})`
  ).bind(...keys.map(key => row[key])).run();
  return { id: result.meta?.last_row_id, action: "inserted" };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Secret"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers });

    try {
      if (!env.DB) return json({ success: false, error: "D1 binding DB missing" }, 500, headers);

      if (path.startsWith("/api/admin/")) {
        if (!env.ADMIN_SECRET) return json({ success: false, error: "ADMIN_SECRET is not configured" }, 503, headers);
        const supplied = request.headers.get("X-Admin-Secret") ||
          (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
        if (supplied !== env.ADMIN_SECRET) return json({ success: false, error: "Unauthorized: Admin Secret गलत है" }, 401, headers);
      }

      if (path === "/api/admin/auth" && request.method === "POST") {
        return json({ success: true, message: "Admin authentication successful" }, 200, headers);
      }

      if (path === "/api/products" && request.method === "GET") {
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
        const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
        const search = (url.searchParams.get("search") || "").trim();
        const category = (url.searchParams.get("category") || "").trim();
        const subcategory = (url.searchParams.get("subcategory") || "").trim();
        const platform = (url.searchParams.get("platform") || "").trim();
        const type = (url.searchParams.get("type") || "").trim();
        let where = " WHERE COALESCE(is_active, 1) = 1 ";
        const params = [];
        if (search) {
          where += " AND (product_name LIKE ? OR COALESCE(brand, '') LIKE ? OR COALESCE(category, '') LIKE ? OR COALESCE(subcategory, '') LIKE ?) ";
          const term = `%${search}%`; params.push(term, term, term, term);
        }
        if (category) { where += " AND LOWER(TRIM(COALESCE(category, ''))) = LOWER(TRIM(?)) "; params.push(category); }
        if (subcategory) { where += " AND LOWER(TRIM(COALESCE(subcategory, ''))) = LOWER(TRIM(?)) "; params.push(subcategory); }
        if (platform) { where += " AND LOWER(TRIM(COALESCE(affiliate_platform, ''))) = LOWER(TRIM(?)) "; params.push(platform); }
        if (type) { where += " AND LOWER(TRIM(COALESCE(product_type, ''))) = LOWER(TRIM(?)) "; params.push(type); }
        const result = await env.DB.prepare(`SELECT * FROM products ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
          .bind(...params, limit, offset).all();
        const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM products ${where}`).bind(...params).first();
        return json({ success: true, total: count?.total || 0, count: result.results.length, products: result.results }, 200, headers);
      }

      // Category list is generated from every active product, not just the first page.
      if (path === "/api/categories" && request.method === "GET") {
        const result = await env.DB.prepare(
          "SELECT DISTINCT TRIM(category) AS category FROM products WHERE COALESCE(is_active, 1) = 1 AND category IS NOT NULL AND TRIM(category) <> '' ORDER BY category COLLATE NOCASE"
        ).all();
        return json({ success: true, categories: (result.results || []).map(r => r.category) }, 200, headers);
      }

      if (path === "/api/subcategories" && request.method === "GET") {
        const category = (url.searchParams.get("category") || "").trim();
        if (!category) return json({ success: true, subcategories: [] }, 200, headers);
        const result = await env.DB.prepare(
          "SELECT DISTINCT TRIM(subcategory) AS subcategory FROM products WHERE COALESCE(is_active, 1) = 1 AND LOWER(TRIM(COALESCE(category, ''))) = LOWER(TRIM(?)) AND subcategory IS NOT NULL AND TRIM(subcategory) <> '' ORDER BY subcategory COLLATE NOCASE"
        ).bind(category).all();
        return json({ success: true, subcategories: (result.results || []).map(r => r.subcategory) }, 200, headers);
      }

      if (path === "/api/admin/products" && request.method === "POST") {
        const p = cleanProduct(await request.json());
        const columns = await productTableColumns(env.DB);
        const saved = await saveProduct(env.DB, p, columns);
        return json({
          success: true, action: saved.action,
          message: saved.action === "updated" ? "मौजूदा Product अपडेट हो गया" : "नया Product सेव हो गया",
          product_id: saved.id
        }, saved.action === "updated" ? 200 : 201, headers);
      }

      if (path === "/api/admin/import-csv" && request.method === "POST") {
        const csvText = await request.text();
        if (!csvText || csvText.length > 10 * 1024 * 1024) {
          return json({ success: false, error: "CSV खाली है या 10 MB से बड़ी है" }, 400, headers);
        }
        const rows = parseCSV(csvText);
        if (rows.length > 1000) return json({ success: false, error: "एक बार में अधिकतम 1000 Products Import कर सकते हैं" }, 400, headers);

        const columns = await productTableColumns(env.DB);
        const imported = [], updated = [], errors = [];
        for (let i = 0; i < rows.length; i++) {
          try {
            const p = cleanProduct(rows[i]);
            const saved = await saveProduct(env.DB, p, columns);
            const item = { row: i + 2, product: p.product_name, id: saved.id };
            if (saved.action === "updated") updated.push(item);
            else imported.push(item);
          } catch (error) {
            errors.push({ row: i + 2, product: rows[i].product_name || "", error: error.message });
          }
        }
        return json({
          success: errors.length === 0,
          message: "CSV Sync पूरी हुई",
          total_rows: rows.length,
          inserted: imported.length,
          updated: updated.length,
          failed: errors.length,
          inserted_products: imported,
          updated_products: updated,
          errors
        }, 200, headers);
      }

      if (path.startsWith("/api/")) return json({ success: false, error: "API route not found" }, 404, headers);
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Website assets not configured", { status: 404 });
    } catch (error) {
      return json({ success: false, error: error.message }, 500, headers);
    }
  }
};
