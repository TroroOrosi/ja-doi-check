// 実際の日本語の文で当てる：日本語版ウィキペディアの記事（DOI を含む）を本文の文字にして貼り、
// 抜き出した番号が、記事の doi.org へのリンク（正解）と一致するかを数える。旧版と新版を並べる。
// 使い方: node corpus_check.mjs <旧 index.html> <新 index.html> [記事数]
import fs from "node:fs";
import vm from "node:vm";

const [oldPath, newPath, nArg] = process.argv.slice(2);
const N = parseInt(nArg || "60", 10);
const UA = { "User-Agent": "ja-doi-check-boundary-test/1.0 (https://github.com/TroroOrosi/ja-doi-check)" };

function load(path) {
  const script = fs.readFileSync(path, "utf8").match(/<script>([\s\S]+)<\/script>/)[1];
  const ctx = vm.createContext({ fetch: async () => { throw new Error("no network"); }, AbortController, setTimeout, clearTimeout });
  vm.runInContext(script, ctx);
  return ctx.JaDoiCheck;
}
const tools = { 旧: load(oldPath), 新: load(newPath) };

async function getJson(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
    const json = await r.json().catch(() => null);
    if (r.ok && json && !json.error) return json;
    const reason = json?.error?.code || "HTTP " + r.status;
    if (i >= 2 || !(r.status === 429 || r.status >= 500 || /ratelimit|maxlag/i.test(reason))) {
      throw new Error("Wikipedia API: " + reason);
    }
    const wait = Math.max(15 * (i + 1), Number(r.headers.get("retry-after")) || 0);
    console.warn(reason, wait, "秒後に再試行");
    await new Promise(resolve => setTimeout(resolve, wait * 1000));
  }
}
const titles = [];
for (const q of ['insource:doi 研究', 'insource:"doi" 論文', 'insource:doi 日本 大学']) {
  const s = await getJson(`https://ja.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=50&srnamespace=0&format=json`);
  for (const h of s.query.search) if (!titles.includes(h.title)) titles.push(h.title);
}
const picked = titles.slice(0, N);
const decodeEnt = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
const stats = { 旧: { found: 0, exact: 0, nonAscii: 0, wrong: [] }, 新: { found: 0, exact: 0, nonAscii: 0, wrong: [] } };
let truthTotal = 0, visibleTotal = 0, lines = 0, parsed = 0;
for (const st of Object.values(stats)) Object.assign(st, { unique: 0, selected: 0, held: 0 });
for (const title of picked) {
  const p = await getJson(`https://ja.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2`);
  const html = p.parse && p.parse.text;
  if (!html) continue;
  parsed++;
  const truth = new Set();
  for (const m of html.matchAll(/href="(?:https?:)?\/\/doi\.org\/([^"]+)"/g)) {
    try { truth.add(decodeURIComponent(decodeEnt(m[1])).toLowerCase()); } catch (_) {}
  }
  truthTotal += truth.size;
  const text = decodeEnt(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<br\s*\/?>|<\/(p|li|div|h\d|tr)>/g, "\n").replace(/<[^>]+>/g, ""));
  const textLines = text.split("\n").filter((l) => /10\.\d{4,9}\//.test(l));
  lines += textLines.length;
  // 同一記事内の同一 DOI の繰り返しは1件。リンク先にだけある DOI は貼り付け対象外。
  const visibleText = textLines.join("\n").toLowerCase();
  const visible = [...truth].filter(doi => visibleText.includes(doi));
  visibleTotal += visible.length;
  for (const [name, api] of Object.entries(tools)) {
    const matched = new Set(), selected = new Set();
    const st = stats[name];
    for (const line of textLines) {
      for (const it of api.extractCitations(line)) {
        if (it.kind !== "doi") continue;
        st.found++;
        if (it.selected === false) st.held++;
        matched.add(it.doi.toLowerCase());
        if (it.selected !== false) selected.add(it.doi.toLowerCase());
        if (/[^\x21-\x7E]/.test(it.doi)) st.nonAscii++;
        if (truth.has(it.doi.toLowerCase())) st.exact++;
        else st.wrong.push({ title, doi: it.doi, line: line.trim().slice(0, 160) });
      }
    }
    st.unique += visible.filter(doi => matched.has(doi)).length;
    st.selected += visible.filter(doi => selected.has(doi)).length;
  }
}
console.log("記事", parsed, "本／DOI 行", lines, "／記事別リンク", truthTotal, "／本文に番号あり", visibleTotal);
for (const [name, st] of Object.entries(stats)) {
  console.log(name, "本文のリンク番号と一致（記事内重複除外）", st.unique, "うち既定で選択", st.selected, "／全抽出中の個別選択待ち（延べ）", st.held);
  console.log(`${name}: 延べ抽出 ${st.found} 件／同じ記事にリンクあり ${st.exact}／リンクなし ${st.wrong.length}／非ASCIIを含む ${st.nonAscii}`);
}
fs.writeFileSync("corpus_wrong.json", JSON.stringify({ 旧: stats.旧.wrong, 新: stats.新.wrong }, null, 1));
for (const w of stats.新.wrong.slice(0, 15)) console.log(`  新で不一致: ${w.doi} | ${w.title} | ${w.line}`);
for (const w of stats.旧.wrong.slice(0, 6)) console.log(`  旧で不一致: ${w.doi} | ${w.title}`);
