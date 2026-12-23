import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("./index.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
const calls = [];
const live = process.argv.includes("--live");
const testFetch = async (url, options) => {
  calls.push(url);
  if (live) return fetch(url, options);
  const target = new URL(url);
  const doi = decodeURIComponent(target.pathname).split("/").slice(-2).join("/");
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
  if (url.includes("unavailable")) return response({}, 503);
  if (url.includes("missing")) {
    return url.includes("doiRA") ? response([{status: "DOI does not exist"}]) : response({responseCode: 100}, 404);
  }
  if (url.includes("doiRA")) {
    return response([{RA: doi.startsWith("10.11517") ? "JaLC" : "Crossref"}]);
  }
  if (url.includes("/api/handles/")) return response({responseCode: 1});
  if (target.hostname === "cir.nii.ac.jp") {
    const requested = target.searchParams.get("q");
    const unrelated = {title: "刺激ある AI コミュニティの復活", "dc:identifier": [{"@type": "cir:DOI", "@value": requested + "-different"}]};
    if (requested.endsWith("wrong-cinii")) return response({items: [unrelated]});
    return response({items: [
      unrelated,
      {title: "巻頭言「刺激ある AI コミュニティの復活」", "dc:identifier": [{"@type": "cir:DOI", "@value": requested}]}
    ]});
  }
  if (url.includes("wrong-cinii")) return response({}, 404);
  return response({message: {title: ["Array programming with NumPy"], issued: {"date-parts": [[2020]]}}});
};
const context = vm.createContext({fetch: testFetch, AbortController, setTimeout, clearTimeout});
vm.runInContext(script, context);
const api = context.JaDoiCheck;
const good = "書誌一致";
const mismatch = "書誌の不一致（要確認）";
const unknown = "確認できなかった";
const missing = "登録が見つからない";
const numpy = "10.1038/s41586-020-2649-2";
const jalc = "10.11517/jjsai.38.1_1";
const cases = [
  ["表題と年", "(2020)「Array programming with NumPy」 " + numpy, good],
  ["JaLC と全角", "「刺激ある AI コミュニティの復活」 ｄｏｉ：１０．１１５１７／ｊｊｓａｉ．３８．１＿１。", good],
  ["DOIのみ", numpy, unknown],
  ["表題の言語違い", "「ナンパイによる配列プログラミング」 " + numpy, unknown],
  ["年の差", "(2016)「Array programming with NumPy」 " + numpy, mismatch],
  ["書誌は一致、主張は要原文確認", "この論文は古典籍の翻刻実験だ。「Array programming with NumPy」 " + numpy, good],
  ["翻訳済みメタデータでも年差がない", "(2020)「分散処理の計算方法」 " + numpy, unknown],
  ...(live ? [
    ["arXiv", "「Attention Is All You Need」 arXiv:1706.03762", good],
    ["実在を確認できない途中切れ", "10.1038/s41557", missing],
    ["別タイトルの同言語照合", "「Computational Modeling of Japanese Climate」 " + numpy, mismatch]
  ] : [
    ["CiNiiは近い識別子で代用しない", "「刺激ある AI コミュニティの復活」 10.11517/wrong-cinii", unknown],
    ["未登録の応答", "10.99999/missing", missing],
    ["503は登録なしにしない", "10.99999/unavailable", unknown],
    ["同じ行の文献を混同しない", "「Array programming with NumPy」 " + numpy + " " + jalc, unknown]
  ])
];
let failures = 0;
for (const [name, draft, expected] of cases) {
  const items = api.extractCitations(draft);
  assert.ok(items.length);
  const result = await api.verifyOne(items[0]);
  if (result.verdict !== expected) failures++;
  console.log((result.verdict === expected ? "PASS " : "FAIL ") + name + " | " + result.verdict);
  assert.ok(result.landingUrl.startsWith("https://doi.org/"));
}
if (!live) {
  const draft = "未公開原稿専用の文言 「Array programming with NumPy」 " + numpy;
  calls.length = 0;
  const items = api.extractCitations(draft);
  assert.equal(calls.length, 0);
  const result = await api.verifyOne(items[0]);
  assert.ok(calls.every(url => !decodeURIComponent(url).includes("未公開原稿")));
  assert.ok(api.buildMarkdown([result]).includes("未確認"));
  const csv = api.buildCsv([{...result, context: "=数式と区別する", humanChecked: true}]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\"'=数式と区別する\""));
  assert.ok(csv.includes("\"確認済\""));
  // 1クリック4区分デモ・差し戻し文面・4系統応答入りGitHub Issue下書きの検証
  const demo = api.buildDemoResults();
  assert.deepEqual(
    Array.from(demo, r => r.verdict),
    [good, mismatch, missing, unknown]
  );
  const returnMsg = api.buildReturnMessage(demo);
  assert.ok(!returnMsg.includes("10.11517/jjsai.38.1_1"), "書誌一致行は差し戻し文面に含めない");
  assert.ok(returnMsg.includes("10.1038/s41586-020-2649-2") && returnMsg.includes("2行目"));
  assert.ok(returnMsg.includes("10.1038/s41557") && returnMsg.includes("3行目"));
  assert.ok(returnMsg.includes("10.11501/3107269") && returnMsg.includes("4行目"));
  assert.ok(returnMsg.includes("https://doi.org/10.1038/s41557"));
  assert.ok(returnMsg.includes("ご確認のお願い"));
  const issueUrl = api.buildIssueUrl(result);
  assert.ok(issueUrl.startsWith("https://github.com/TroroOrosi/ja-doi-check/issues/new?"));
  const decodedIssue = decodeURIComponent(issueUrl);
  assert.ok(decodedIssue.includes(numpy));
  assert.ok(decodedIssue.includes("doi.org (doiRA / Handle):"));
  assert.ok(decodedIssue.includes("Crossref API:"));
  assert.ok(decodedIssue.includes("JaLC / CiNii Research:"));
  assert.ok(decodedIssue.includes("DataCite / OpenAlex:"));
  assert.ok(!decodedIssue.includes("未公開原稿専用の文言"), "未公開原稿の本文はIssue下書きに絶対に含めない");
  console.log("PASS 抽出時の通信なし・原稿非送信・4区分デモ・要確認行のみ差し戻し文面・4系統応答入りIssue下書き（本文非混入）");
}
console.log("判定 " + (cases.length - failures) + "/" + cases.length);
if (failures) process.exitCode = 1;
