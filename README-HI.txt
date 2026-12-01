dpgpstore — Category / Subcategory Recovery ZIP

इस ZIP में:
1. worker.js
2. index.html

महत्वपूर्ण:
- अपने मौजूदा wrangler.jsonc को इस ZIP से replace न करें।
- मौजूदा Cloudflare D1 binding का नाम DB ही रहना चाहिए।
- database_name और database_id को अपने मौजूदा wrangler.jsonc / Cloudflare binding से ही रखें।
- इस ZIP में D1 data या schema delete/modify करने वाला SQL नहीं है।
- यह ZIP Price Auto Sync नहीं जोड़ता।

GitHub पर:
1. पहले repository की worker.js और index.html का backup रखें।
2. इस ZIP से केवल worker.js और index.html को repository root में upload करके पुराने files replace करें।
3. wrangler.jsonc, style.css, admin.html और बाकी files को न बदलें।
4. Commit के बाद Cloudflare deployment complete होने दें।

Deploy के बाद टेस्ट:
- /api/categories
- /api/subcategories?category=Fashion
- /api/products?limit=5

यदि /api/products पर फिर भी "D1_ERROR: Network connection lost" आए, तो यह सिर्फ Category UI की समस्या नहीं है। Cloudflare में Worker के Production Settings > Bindings में DB को सही D1 database से जोड़कर देखना होगा। इस error का कारण केवल HTML बदलने से ठीक नहीं होगा।
