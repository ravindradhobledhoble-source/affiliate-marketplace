dpgpstore Category–Subcategory Fix

Files:
- worker.js: API filters category + subcategory, search includes category/subcategory, category lists are built from ALL active products.
- index.html: category/subcategory chips load from dedicated APIs; subcategory click sends subcategory= (not search=).
- wrangler.jsonc: existing deployment configuration copied from supplied project archive.

Deploy steps:
1. Backup current Cloudflare project files.
2. Replace worker.js and index.html with these files.
3. Keep your existing D1 binding named DB and ADMIN_SECRET secret.
4. Deploy to Production.
5. Test /api/categories, /api/subcategories?category=Fashion and website filters.

Important:
- This ZIP does NOT add live price sync or scheduled product scraping.
- It does NOT change existing product category/subcategory values in D1; it fixes how values are listed and filtered. Correct the CSV/data separately before importing.
- Test on Preview first if available.
