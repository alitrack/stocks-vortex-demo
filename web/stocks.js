const $ = (id) => document.getElementById(id);
const url = new URL(location.href);
let language = url.searchParams.get("lang");
if (!["en", "zh"].includes(language)) {
  try { language = localStorage.getItem("stocksLanguage"); } catch {}
}
const zh = language === "zh";
const tr = (english, chinese) => zh ? chinese : english;
if (zh) {
  document.documentElement.lang = "zh-CN";
  $("baseline").href += "?lang=zh";
  $("compare").href += "?lang=zh";
  document.title = "数据集 / 美股行情 — Vortex + DuckDB";
  document.querySelectorAll("[data-zh]").forEach(el => el.textContent = el.dataset.zh);
}
$("language").textContent = tr("中文", "English");
$("language").lang = tr("zh-CN", "en");
$("language").onclick = () => {
  const next = tr("zh", "en");
  try { localStorage.setItem("stocksLanguage", next); } catch {}
  const target = new URL(location.href);
  target.searchParams.set("lang", next);
  location.assign(target);
};
const repo = new URL(".", location.href).href;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const number = (x) => x.toLocaleString("en-US");
const size = (x) =>
  x >= 1048576
    ? (x / 1048576).toFixed(2) + " MiB"
    : (x / 1024).toFixed(1) + " KiB";
function highlight(el, s) {
  el.innerHTML = s
    .split(/('[^']*'|\b\w+\b)/g)
    .map((w) => {
      const tag =
        /^(SELECT|AS|GROUP|BY|LIMIT|HAVING|ON|AND|ORDER|WHERE|WITH|FROM|JOIN|INNER|DESC|ASC|OVER|PARTITION|LEFT|UNION|ALL|FILTER|CREATE|VIEW|OR|REPLACE|DATE|BETWEEN|import|print)$/i.test(
          w,
        )
          ? "b"
          : /^['0-9]/.test(w)
            ? "i"
            : /^(count|year|max|min|avg|round|sum|read_vortex|lag|date_trunc|date_part|quantile_cont|cast)$/i.test(
                  w,
                )
              ? "em"
              : "";
      return tag ? `<${tag}>${esc(w)}</${tag}>` : esc(w);
    })
    .join("");
}
function theme(dark) {
  document.body.classList.toggle("dark", dark);
  $("theme").textContent = dark ? tr("light", "浅色") : tr("dark", "深色");
}
try {
  theme(localStorage.stocksTheme === "dark");
} catch {}
$("theme").onclick = () => {
  theme(!document.body.classList.contains("dark"));
  try {
    localStorage.stocksTheme = document.body.classList.contains("dark")
      ? "dark"
      : "light";
  } catch {}
};
async function copy(btn, text) {
  const old = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = tr("copied", "已复制");
  } catch {
    btn.textContent = tr("Copy manually", "请手动复制");
  }
  setTimeout(() => (btn.textContent = old), 1700);
}
const sql = `LOAD vortex;\nSELECT date, price FROM read_vortex('${repo}data/daily_I.vortex')\nWHERE symbol = 'IBM' ORDER BY date LIMIT 10;`;
function snippet(py) {
  highlight(
    $("snippet"),
    py ? `import duckdb\nprint(duckdb.sql("""${sql}""").fetchall())` : sql,
  );
  for (const id of ["cli", "python"])
    $(id).setAttribute("aria-pressed", String((id === "python") === py));
}
$("cli").onclick = () => snippet(false);
$("python").onclick = () => snippet(true);
snippet(false);
$("copy").onclick = () => copy($("copy"), $("snippet").textContent);
const statusEl = $("engineStatus"),
  SMALL = ["stocks_symbols", "stocks_listings", "stocks_intraday_symbols"];
const loaded = new Set();
const narrow = new Set();
const available = (key, join) => loaded.has(key) && (join || !narrow.has(key));
let db, conn, ready, STATS;
try {
  const response = await fetch("stats.json", { cache: "no-cache" });
  if (!response.ok) throw Error(response.status);
  STATS = await response.json();
  if (STATS.format !== "vortex") throw Error(tr("Version mismatch. Reload the page.", "版本不一致，请刷新页面"));
} catch (e) {
  $("summary").textContent = tr("Catalog unavailable · ", "目录加载失败 · ") + e.message;
  throw e;
}
const files = STATS.files;
async function boot() {
  const duckdb = await import("./vendor/duckdb-wasm.esm.js");
  const t0 = performance.now();
  const worker = await duckdb.createWorker(
    new URL("./vendor/duckdb-browser-eh.worker.js", location.href).href,
  );
  statusEl.textContent = tr("Starting the engine…", "实例化引擎…");
  db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), worker);
  await db.instantiate(new URL("./vendor/duckdb-eh.wasm", location.href).href);
  conn = await db.connect();
  const bootMs = Math.round(performance.now() - t0);
  statusEl.textContent = `${tr("Ready", "已就绪")} · ${bootMs} ms ${tr("startup · memory", "启动 · 内存")}`;
  updateMeta();
}
async function start() {
  if (!ready) {
    statusEl.textContent = tr("Loading DuckDB…", "正在加载 DuckDB…");
    ready = boot().catch((e) => {
      ready = null;
      statusEl.textContent = tr("Engine unavailable. Run again to retry.", "引擎加载失败，点击运行重试");
      throw e;
    });
  }
  await ready;
}
// A content key separates deployments, including replacements of equal length.
async function fetchBuf(name) {
  const { bytes, sha256, pointFile } = assets[name];
  const path = `${pointFile ? "points" : "data"}/${name}.vortex`;
  const verify = sha256 && globalThis.crypto?.subtle;
  const key = `${path}?v=${sha256}`;
  let cache;
  async function checked(response) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.length !== bytes) throw Error(`${path} ${tr("size mismatch", "长度不符")}`);
    if (verify) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      const hex = Array.from(hash, x => x.toString(16).padStart(2, "0")).join("");
      if (hex !== sha256) throw Error(`${path} ${tr("checksum mismatch. Reload the page.", "校验失败，请刷新页面")}`);
    }
    return buf;
  }
  if (verify && globalThis.isSecureContext) {
    try {
      cache = await caches.open(`vortex-stocks-v1:${new URL(".", location.href).pathname}`);
      const hit = await cache.match(key);
      if (hit) return await checked(hit);
    } catch (error) {
      console.warn(tr("Cache unavailable. Downloading again.", "本地缓存不可用，重新下载"), error);
    }
  }
  const response = await fetch(sha256 ? key : path);
  if (!response.ok) throw Error(`${path} HTTP ${response.status}`);
  const buf = await checked(response);
  if (cache) {
    try {
      await cache.put(key, new Response(buf));
    } catch (error) {
      console.warn(tr("Cannot persist cache. Using memory only.", "本地缓存写入失败，仅使用内存"), error);
    }
  }
  return buf;
}

const assets = { ...files };
for (const [name, meta] of Object.entries(files)) {
  meta.row_groups.forEach((g, i) => {
    if (g.point) assets[`${name}_${i}`] = { ...g.point, rows: g.rows, pointFile: true };
  });
}
// ---------- file resolution ----------
function chunkOf(ch) {
  return ch <= "G" ? "A_to_G" : ch <= "P" ? "H_to_P" : "Q_to_Z";
}

function filesFor(card, params) {
  const dailyAll = Object.keys(STATS.files)
    .filter((k) => k.startsWith("daily_"))
    .sort();
  const intraAll = Object.keys(STATS.files)
    .filter((k) => k.startsWith("intraday_"))
    .sort();
  switch (card.files) {
    case "none":
      return [];
    case "daily_all":
      return dailyAll;
    case "intraday_all":
      return intraAll;
    case "both_all":
      return dailyAll.concat(intraAll);
    case "daily_sym": {
      const s = (params.symbol || "").toUpperCase();
      return s ? ["daily_" + s[0]] : [];
    }
    case "intraday_symdate": {
      const s = (params.symbol || "").toUpperCase();
      const d = params.date || "";
      if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return [];
      return ["intraday_" + d.slice(0, 4) + "_" + chunkOf(s[0])];
    }
  }
  return [];
}

function estimateFor(card, params) {
  const raw = filesFor(card, params);
  const names = raw.filter((n) => STATS.files[n]);
  const missing = raw.filter((n) => !STATS.files[n]);
  if (missing.length) {
    return {
      text: `⚠ ${tr("Missing shard", "无对应数据文件")}：${missing.join(", ")}${tr(" (check symbol and year)", "（该 symbol/年份组合可能无数据）")}`,
      names: [],
      need: [],
      bytes: 0,
      missing,
    };
  }
  let extra = "";
  if ((card.id === "q01" || card.id === "q05") && names.length === 1) {
    const parent = names[0];
    const symbol = params.symbol.toUpperCase();
    const groups = files[parent].row_groups;
    const hits = groups.flatMap((g, i) =>
      symbol >= g.sym_min && symbol <= g.sym_max &&
      (!params.date || !g.time_min || !g.time_max ||
        (params.date >= g.time_min.slice(0, 10) && params.date <= g.time_max.slice(0, 10)))
        ? [`${parent}_${i}`] : [],
    );
    if (!available(parent, false) && hits.length && hits.every(k => assets[k]?.pointFile)) {
      names.splice(0, 1, ...hits);
      extra = ` · ${hits.length}/${groups.length} ${tr("row groups · selected columns", "行组 · 仅查询所需列")}`;
    }
  }
  for (const small of SMALL) {
    if (card.sql.split(/\W+/).includes(small)) names.push(small);
  }
  const bytes = names.reduce((n, k) => n + assets[k].bytes, 0);
  const need = names.filter(k => !available(k, card.id === "j1"));
  const pending = need.reduce((n, k) => n + assets[k].bytes, 0);
  return {
    text: `${names.length} ${tr("files", "个文件")} · ${size(bytes)}${extra} · ` +
      (need.length ? `${tr("Download up to", "最多下载")} ${size(pending)}` : tr("in memory", "已在内存")),
    names, need, bytes, missing: [],
  };
}

// Process one shard at a time. A worker failure discards the decoder only.
let decoder, sequence = 0;
function callDecoder(type, params) {
  return new Promise((resolve, reject) => {
    decoder ??= new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    const id = ++sequence;
    const timeout = setTimeout(() => fail("Vortex timeout"), 120000);
    function fail(message) {
      clearTimeout(timeout);
      decoder.terminate();
      decoder = null;
      reject(new Error(String(message)));
    }
    decoder.onerror = e => fail(e.message);
    decoder.onmessage = ({data}) => {
      if (id !== data.id) return;
      clearTimeout(timeout);
      if (data.type !== "result") return fail(data.error);
      resolve(data.data);
    };
    decoder.postMessage({type, id, ...params});
  });
}
function relation(name) {
  if (!/^[a-zA-Z0-9_]+$/.test(name)) throw Error("Invalid identifier");
  return `vx_${name}`;
}
async function ensureFiles(names, onProgress, join = false) {
  const want = names.filter(k => !available(k, join));
  const metrics = { files: want.length, ipc: 0, decode: 0, ingest: 0 };
  for (const [index, name] of want.entries()) {
    onProgress?.(index+1, want.length);
    const buf = await fetchBuf(name);
    const before = performance.now();
    const file = new File([buf], name + ".vortex");
    const {rowCount} = await callDecoder("open", {file});
    if (rowCount !== assets[name].rows) throw Error(`Unexpected rows in ${name}`);
    const ipc = await callDecoder("previewData", {nodeId:"root", rowLimit:rowCount});
    decoder.postMessage({type:"close"});
    const decoded = performance.now();
    metrics.ipc += ipc.byteLength;
    metrics.decode += decoded - before;
    const target = relation(name);
    loaded.delete(name);
    narrow.delete(name);
    await conn.query(`DROP TABLE IF EXISTS ${target}`);
    await conn.insertArrowFromIPCStream(ipc, {name:target, create:true});
    const count = await conn.query(`SELECT count(*) AS n FROM ${target}`);
    if (Number(count.getChildAt(0).get(0)) !== rowCount) throw Error(`Incomplete import ${name}`);
    metrics.ingest += performance.now() - decoded;
    loaded.add(name);
    updateMeta();
  }
  // J1 needs only symbol and price. Release unused columns before its hash join.
  if (join) {
    for (const name of names) {
      if (narrow.has(name)) continue;
      const table = relation(name);
      await conn.query(`CREATE OR REPLACE TABLE ${table} AS SELECT symbol, price FROM ${table}`);
      narrow.add(name);
    }
  }
  for (const small of SMALL) {
    if (names.includes(small)) await rebuildView(small, [small]);
  }
  const daily = names.filter((x) => x.startsWith("daily_"));
  if (daily.length) await rebuildView("stocks_daily", daily);
  const intra = names.filter((x) => x.startsWith("intraday_"));
  if (intra.length) await rebuildView("stocks_intraday", intra);
  return metrics;
}

async function rebuildView(view, names) {
  const sql = names.map(k => `SELECT * FROM ${relation(k)}`).join(" UNION ALL ");
  await conn.query(`CREATE OR REPLACE VIEW ${view} AS ${sql}`);
}

function updateMeta() {
  const bytes = [...loaded].reduce((n, k) => n + assets[k].bytes, 0);
  $("mCached").textContent = `${size(bytes)} / ${loaded.size} ${tr("files", "文件")}`;
}

const tableNames = [
  "stocks_daily",
  "stocks_intraday",
  "stocks_intraday_symbols",
  "stocks_listings",
  "stocks_symbols",
];
const tables = tableNames.map((name, i) => {
  const keys = Object.keys(files)
    .filter((k) =>
      i === 0
        ? k.startsWith("daily_")
        : i === 1
          ? k.startsWith("intraday_")
          : k === name,
    )
    .sort();
  const sum = (k) => keys.reduce((n, key) => n + files[key][k], 0);
  return {
    name,
    keys,
    rows: sum("rows"),
    bytes: sum("bytes"),
    raw: sum("raw"),
    parts: keys.length,
  };
});
const sum = (k) => tables.reduce((n, t) => n + t[k], 0);
$("summary").textContent =
  zh ? `5 张表 · ${number(sum("rows"))} 行 · 压缩后 ${size(sum("bytes"))} · ${sum("parts")} 个文件 · Vortex 0.92` : `5 tables · ${number(sum("rows"))} rows · ${size(sum("bytes"))} compressed · ${sum("parts")} files · Vortex 0.92`;
const labels = {
  rows: tr("ROWS", "行数"),
  bytes: tr("SIZE", "大小"),
  raw: tr("PARQUET", "Parquet"),
  parts: tr("FILES", "文件数"),
};
let order = "",
  dir = -1,
  queue = Promise.resolve();
const refresh = [];
function task(btn, el, fn) {
  btn.disabled = true;
  el.textContent = tr("Queued…", "等待执行…");
  queue = queue.then(async () => {
    try {
      el.textContent = tr("Starting…", "正在启动…");
      await start();
      await fn();
    } catch (e) {
      el.textContent = tr("Query failed · ", "执行失败 · ") + e.message + tr(" · Please retry", " · 请重试");
    } finally {
      btn.disabled = false;
      refresh.forEach((f) => f());
    }
  });
}
function catalog() {
  const list = order
    ? [...tables].sort((a, b) => dir * (a[order] - b[order]))
    : tables;
  $("catalog").innerHTML = `<table><thead><tr><th>${tr("TABLE", "表名")}</th>${Object.entries(
    labels,
  )
    .map(
      ([k, l]) =>
        `<th><button data-sort="${k}">${l} ${order === k && dir === 1 ? "▲" : "▼"}</button></th>`,
    )
    .join("")}</tr></thead><tbody>${list
    .map(
      (t) =>
        `<tr><td><div class="line"><code>${t.name}</code><span class="right"><button data-view="${t.name}">${tr("view", "查看")}</button> <button data-download="${t.name}">${tr("download", "下载")}</button></span></div></td>${Object.keys(
          labels,
        )
          .map(
            (k) =>
              `<td data-k="${labels[k]}" style="--w:${(100 * t[k]) / Math.max(...tables.map((v) => v[k]))}%">${k === "rows" || k === "parts" ? number(t[k]) : size(t[k])}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
}
catalog();
const panel = $("panel");
$("catalog").onclick = (e) => {
  const { sort, view, download } = e.target.dataset;
  if (sort) {
    dir = order === sort ? -dir : -1;
    order = sort;
    catalog();
    return;
  }
  const t = tables.find((t) => t.name === (view || download));
  if (!t) return;
  panel.hidden = false;
  panel.innerHTML = `<div class="line"><b>${t.name}</b><button class="right">${tr("Close ×", "关闭 ×")}</button></div>`;
  panel.querySelector("button").onclick = () => (panel.hidden = true);
  if (download) {
    panel.insertAdjacentHTML(
      "beforeend",
      `<p>${tr("Choose a shard", "选择分片")} · ${t.parts} ${tr("Vortex files", "个 Vortex 文件")}</p><div class="links">${t.keys.map((k) => `<a href="${files[k].path}" download>${k} ↓ ${size(files[k].bytes)}</a>`).join("")}</div>`,
    );
  } else {
    panel.insertAdjacentHTML(
      "beforeend",
      `<label>${tr("Sample shard", "样本分片")} <select>${t.keys.map((k) => `<option>${k}</option>`).join("")}</select></label> <button class="preview">${tr("Preview 20 rows", "查看前 20 行")}</button><div class="result"></div>`,
    );
    const sel = panel.querySelector("select"),
      btn = panel.querySelector(".preview"),
      res = panel.querySelector(".result");
    btn.onclick = () => {
      const k = sel.value;
      sel.disabled = true;
      task(btn, res, async () => {
        try {
          await ensureFiles([k]);
          const table = await conn.query(
            `SELECT * FROM ${relation(k)} LIMIT 20`,
          );
          result(res, k, table, tr("Shard preview", "分片样本"));
        } finally {
          sel.disabled = false;
        }
      });
      queue.finally(() => (sel.disabled = false));
    };
    sel.onchange = () => btn.click();
    btn.click();
  }
  panel.scrollIntoView({ block: "nearest" });
};
const descriptions = [
  tr("Daily prices, volume, open, low and high by symbol", "日线 · 每只股票每天的价格、成交量和开低高价"),
  tr("Intraday time, price, cumulative volume, asks and bids", "日内报价 · 时间、价格、累计成交量与买卖报价"),
  tr("Symbols and quote counts by year", "按年记录的股票代码和报价次数"),
  tr("Stock symbols, companies and markets", "股票代码、公司名与挂牌市场"),
  tr("Daily symbols and company names", "日线股票代码与公司名"),
];
$("schema").innerHTML = tables
  .map(
    (t, i) =>
      `<details><summary>${t.name} · ${descriptions[i]}</summary><pre>${files[t.keys[0]].columns.map(([n, type]) => n.padEnd(24) + type).join("\n")}</pre></details>`,
  )
  .join("");
function result(el, id, table, info) {
  const cols = table.schema.fields,
    vecs = cols.map((f, i) => table.getChildAt(i));
  const data = Array.from({ length: table.numRows }, (_, i) =>
    cols.map((f, j) => {
      const v = vecs[j].get(i);
      if (v == null) return "";
      if (/Timestamp|Date/.test(String(f.type)))
        return new Date(Number(v))
          .toISOString()
          .slice(0, /Timestamp/.test(String(f.type)) ? 19 : 10)
          .replace("T", " ");
      return String(v);
    }),
  );
  const heads = cols.map((f) => f.name);
  el.innerHTML = `<div class="line rt">${esc(info)} · ${tr(`${number(data.length)} rows`, `返回 ${number(data.length)} 行`)} ${data.length > 100 ? tr(" · first 100 shown", " · 预览前 100 行") : ""}<button class="right">CSV ↓</button></div>`;
  el.querySelector("button").onclick = () => {
    const csv = [heads, ...data]
      .map((row) =>
        row.map((x) => '"' + x.replaceAll('"', '""') + '"').join(","),
      )
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    );
    a.download = id + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };
  if (data.length > 1 && ["q01", "q07", "a2", "q06"].includes(id)) {
    const j = id === "a2" ? 2 : 1,
      ys = data.map((r) => Number(r[j])),
      hi = Math.max(...ys),
      lo = Math.min(0, ...ys),
      x = (i) => 60 + (880 * i) / (ys.length - 1),
      y = (v) => 175 - (150 * (v - lo)) / (hi - lo || 1);
    el.insertAdjacentHTML(
      "beforeend",
      `<svg class="plot" role="img" aria-label="${heads[j]}" viewBox="0 0 1000 215"><path d="M60 24V175H940" stroke="currentColor" fill="none"/><polyline points="${ys.map((v, i) => x(i) + "," + y(v)).join(" ")}" stroke="var(--link)" fill="none" stroke-width="2"/><g fill="currentColor"><text x="62" y="16">${heads[j]} · max ${hi}</text><text x="60" y="200">${esc(data[0][0])}</text><text text-anchor="end" x="940" y="200">${esc(data.at(-1)[0])}</text></g></svg>`,
    );
  }
  el.insertAdjacentHTML(
    "beforeend",
    `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${data
      .slice(0, 100)
      .map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`)
      .join("")}</tbody></table></div>`,
  );
}
const questions = [
  [
    tr("How much did one IBM share cost?", "当年买一股 IBM 要多少钱？"),
    tr("IBM traded at $364.75 on January 2, 1970. Weeks start on Monday, so the first row is dated December 29, 1969. Try INTC.", "1970 年 1 月 2 日的记录是 364.75 美元。按周一分组，第一行会落到 1969 年 12 月 29 日。试试把 IBM 换成 INTC。"),
  ],
  [
    tr("Which stocks have over 5,000 daily records?", "哪些股票留下了五千条以上的日线？"),
    tr("Rank symbols by record count alongside their historical names. The first date marks the start of coverage.", "按记录数排列，附上当时的公司名。第一条记录只能说明数据从哪天开始覆盖。"),
  ],
  [
    tr("Which stocks fell the most on October 19, 1987?", "1987 年 10 月 19 日，哪些股票跌得最狠？"),
    tr("Compare Black Monday with the previous recorded close. Exclude prior prices of $1 or less.", "逐只比较黑色星期一与上一个有记录交易日的收盘价，过滤前收盘价不超过 1 美元的股票。"),
  ],
  [
    tr("Which listings share the same markets?", "各个挂牌市场组合有多少只股票？"),
    tr("Group each symbol by its set of markets and count the symbols in each group.", "把同一代码的挂牌市场排成一组，再数每种组合有多少只股票。"),
  ],
  [
    tr("How did volume change during the day?", "一天之内，成交量怎样变化？"),
    tr("Subtract consecutive cumulative values to estimate interval volume. The first row has no previous value. Choose a date in 2008–2011.", "用前后两次累计成交量的差估算区间成交量。第一条缺少前值。可选 2008–2011 年。"),
  ],
  [
    tr("How many quotes did companies get each year?", "一年收到的报价有多少？"),
    tr("Compare the mean and median and count companies with fewer than 100 quotes per year.", "看均值与中位数的距离，再数一年不足 100 条报价的公司。"),
  ],
  [
    tr("Which hour has the most quotes?", "一天里，哪个小时报价最密集？"),
    tr("Count quotes by hour using source timestamps. A quote need not lead to a trade.", "按源文件时间分小时计数，一条报价不一定对应一笔成交。"),
  ],
  [
    tr("Do the quote counts match the source catalog?", "原始目录和文件里的报价数相符吗？"),
    tr("Check annual totals against actual intraday rows and compare the date ranges of both price tables.", "比较年度清单承诺的报价数与实际日内行数，并查看两种行情的日期范围。"),
  ],
  [
    tr("Which stocks have the most daily records?", "哪些股票的日线最完整？"),
    tr("Compare average price, peak high and total volume for the top 100 by row count.", "按日线条数取前 100 名，一起看均价、最高价和累计成交量。"),
  ],
  [
    tr("How did daily coverage and mean prices change by year?", "各年的日线记录数和均价如何变化？"),
    tr("Each row has equal weight. Stock splits and changes in the mix of stocks affect the mean.", "按记录等权计算。股票构成与拆股都会影响均价。"),
  ],
  [tr("Which symbols have the most intraday quotes?", "哪些代码的日内报价最多？"), tr("Compare mean and maximum prices for the top 100 by quote count.", "按报价条数取前 100 名，比较均价和最高报价。")],
  [
    tr("How many quotes exceeded one cent?", "高于一美分的报价有多少？"),
    tr("The raw volume sum counts cumulative values repeatedly. Do not use it as total traded volume.", "同时展示原始 volume 字段的和。累计值直接相加会重复计算，不能当成总成交量。"),
  ],
  [tr("How wide is the bid–ask spread?", "买卖报价之间相差多少？"), tr("Average the spread only when both prices are positive.", "只对买价、卖价均为正的记录计算平均价差。")],
  [
    tr("How many daily and intraday pairs share a symbol?", "同一代码的日线和日内报价能配成多少对？"),
    tr("Join stress test. Match by symbol across all dates and rank the top 20 by pair count. Use a desktop browser.", "关联压力测试。仅按代码连接，忽略日期，取配对最多的 20 个代码。建议用桌面浏览器运行。"),
  ],
];
for (const [i, q] of window.QUERIES.entries()) {
  const el = document.createElement("section");
  el.id = q.id;
  const [title, note] = questions[i];
  el.innerHTML = `<div class="band"><div class="line"><b>${title}</b> <a href="#${q.id}">#${i + 1}</a> <a href="compare.html?lang=${tr('en','zh')}#${q.id}">${tr('Compare','对比')}</a><span class="right"><button class="copy">${tr("copy", "复制")}</button> <button class="run">${tr("run", "运行")}</button></span></div><div class="note">${note}</div><div class="line params">${Object.entries(
    q.params,
  )
    .map(
      ([k, p]) =>
        `<label>${k} <input name="${k}" value="${p.default}" spellcheck="false"></label>`,
    )
    .join(
      "",
    )}<span class="est"></span></div></div><pre></pre><div class="result" role="status"></div>`;
  $("cards").append(el);
  const inputs = [...el.querySelectorAll("input")],
    btn = el.querySelector(".run"),
    box = el.querySelector(".result"),
    copyBtn = el.querySelector(".copy");
  function update() {
    let query = q.sql,
      valid = true,
      original = true;
    const params = {};
    for (const inp of inputs) {
      const k = inp.name,
        v = inp.value.trim().toUpperCase(),
        spec = q.params[k];
      params[k] = v;
      const ok = new RegExp("^(?:" + spec.pattern + ")$").test(v);
      valid &&= ok;
      original &&= spec.default === v;
      inp.classList.toggle("bad", !ok);
      query = query.replaceAll(
        `@@${k}@@`,
        () => `'${v.replaceAll("'", "''")}'`,
      );
    }
    const est = estimateFor(q, params);
    const needed = est.need.reduce((n, k) => n + assets[k].bytes, 0);
    el.querySelector(".est").textContent = valid
      ? est.text
      : tr("Check the symbol or date format", "请检查代码或日期格式");
    highlight(el.querySelector("pre"), query + ";");
    copyBtn.onclick = () => copy(copyBtn, query + ";");
    return { est, query, valid, original, needed };
  }
  inputs.forEach(
    (inp) =>
      (inp.oninput = () => {
        box.replaceChildren();
        update();
      }),
  );
  refresh.push(update);
  update();
  btn.onclick = () => {
    const { est, query, valid, original, needed } = update();
    if (!valid || est.missing.length) {
      box.textContent = tr("Check the input and available shards", "请检查输入和可用分片");
      return;
    }
    if (
      est.bytes > 300e6 &&
      !confirm(
        tr(`Data size ${size(est.bytes)}. Load ${size(needed)} more plus working memory. Continue?`, `涉及 ${size(est.bytes)} 数据，需再加载 ${size(needed)}，运行时还需要额外内存。继续？`),
      )
    )
      return;
    inputs.forEach((i) => (i.disabled = true));
    task(btn, box, async () => {
      const t = performance.now();
      const metrics = await ensureFiles(
        est.names,
        (i, n) => (box.textContent = `${tr("Loading shards", "加载分片")} ${i}/${n} …`),
        q.id === "j1",
      );
      const start = performance.now();
      const table = await conn.query(query);
      const end = performance.now();
      const ms = n => `${n.toFixed(1)} ms`;
      const row = $(`timing-${q.id}`);
      const values = [metrics.files, size(metrics.ipc), ms(metrics.decode),
        ms(metrics.ingest), ms(end-start), ms(end-t)];
      values.forEach((value, i) => row.cells[i+1].textContent = value);
      const check = original
        ? table.numRows === q.expectRows
          ? tr("Row count matches baseline", "行数与基准一致")
          : `${tr("Unexpected count, expected", "行数不符，预期")} ${q.expectRows}`
        : tr("Custom parameters", "自选参数");
      result(
        box,
        q.id,
        table,
        `${check} · ${tr("Files and views", "文件与视图")} ${(start - t).toFixed(1)} ms · SQL ${(end - start).toFixed(1)} ms`,
      );
    });
    queue.finally(() => inputs.forEach((i) => (i.disabled = false)));
  };
  $("timings").insertAdjacentHTML(
    "beforeend",
    `<tr id="timing-${q.id}"><td><a href="#${q.id}">${q.id}</a></td>${"<td>—</td>".repeat(6)}</tr>`,
  );
}
if (location.hash) $(location.hash.slice(1))?.scrollIntoView();
