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

  // 文中に書いた DOI：照会先へ送る文字列そのものを見る（かっこ・助詞・句点・全角・DOI内のかっこ）
  const lancet = "10.1016/S0140-6736(20)30183-5";
  const inText = [
    ["詳しくは (doi:10.1038/s41586-020-2649-2)を参照します。", numpy],
    ["詳しくは doi:10.1038/s41586-020-2649-2を参照します。", numpy],
    ["doi:10.1038/s41586-020-2649-2が示すように、", numpy],
    ["（doi:10.1038/s41586-020-2649-2）を参照。", numpy],
    ["（ｄｏｉ：１０．１０３８／ｓ４１５８６－０２０－２６４９－２）を参照します。", numpy],
    ["https://doi.org/10.11517/jjsai.38.1_1は巻頭言である。", jalc],
    ["Harris ら 10.1038/s41586-020-2649-2（2020）による。", numpy],
    ["（doi:10.1016/S0140-6736(20)30183-5）を参照。", lancet],
    ["doi:10.1016/S0140-6736(20)30183-5では、", lancet],
    ["https://doi.org/10.1038/s41586-020-2649-2?utm_source=x を見た。", numpy],
    ["arXiv:1706.03762を参照します。", "10.48550/arXiv.1706.03762"],
    ["<doi:10.1038/s41586-020-2649-2>を参照。", numpy],
    ["古い形式 doi:10.1002/1529-0131(200002)43:2<259::AID-ANR4>3.0.CO;2-W。", "10.1002/1529-0131(200002)43:2<259::AID-ANR4>3.0.CO;2-W"],
    // 別の会社の AI が崩しに挙げた形
    ["(doi:10.1038/s41586-020-2649-2)Appendix A を参照。", numpy],
    ["doi:10.1038/s41586-020-2649-2(2020)を参照。", numpy],
    ["doi:10.1016/S0140-6736（20）30183-5。", lancet],
    ["詳細はdoi:10.1038/s41586-020-2649-2．Fig.1を参照．", numpy],
    ["[doi:10.1038/s41586-020-2649-2](https://example.com/private/draft)", numpy],
    ["doi:10.1038/s41586-020-2649-2＜PDF＞", numpy],
    ["doi:10.1038/s41586-020-2649-2(要確認)", numpy],
    ["<p>doi:10.1038/s41586-020-2649-2</p>", numpy],
    ["https://onlinelibrary.wiley.com/doi/10.1002/anie.202000001/full を見た", "10.1002/anie.202000001"],
    // 2026-12-25 監査で見つけた境界ケース（引用番号・注記・全角区切り・%エンコード・arXiv html）
    ["[10.1038/s41586-020-2649-2][SECRET_REF] を確認。", numpy],
    ["doi:10.11517/jjsai.38.1_1[1] を確認。", jalc],
    ["doi:10.1038/s41586-020-2649-2(SECRET_CLIENT) を参照。", numpy],
    ["doi:10.11517/jjsai.38.1_1(Fig.1)を参照。", jalc],
    ["doi:10.1038/s41586-020-2649-2;SECRET_NOTE を要確認。", numpy],
    ["doi:10.1038/s41586-020-2649-2：SECRET_CORP を参照。", numpy],
    ["doi:10.11517/jjsai.38.1_1／SECRET_DIV を参照。", jalc],
    ["doi:10.1038/s41586-020-2649-2（2020）SECRET_AUTHOR による。", numpy],
    ["doi:10.1038/s41586-020-2649-2（2020）12頁を参照。", numpy],
    ["https://doi.org/10.1038/s41586-020-2649-2%E3%80%82", numpy],
    ["https://doi.org/10.11517/jjsai.38.1_1%20(2023)", jalc],
    ["https://arxiv.org/html/1706.03762 を参照。", "10.48550/arXiv.1706.03762"],
    ["arXiv：1706.03762 を参照。", "10.48550/arXiv.1706.03762"],
    // 2026-12-25 codex-mid の反例（未閉鎖開きかっこ・全角末尾数字・入れ子注記・全角ハイフン/スラッシュ・1桁巻号SICI・%23 SICI）
    ["10.1038/s41586-020-2649-2%28ClientA%20internal%29", numpy],
    ["10.1038/s41586-020-2649-２：ClientA", numpy],
    ["10.1038/s41586-020-2649-2(rev(2)-ClientA)", numpy],
    ["10.1038/s41586-020-2649-2（2026）1234-ClientA", numpy],
    ["10.1038／s41586-020-2649-2", numpy],
    ["10.1038/s41586－020-2649-2", numpy],
    ["https://arxiv.org/abs／2403.04692v1", "10.48550/arXiv.2403.04692"],
    ["10.1002/(sici)1099-0836（199603）5:1<30::aid-bse38>3.0.co;2-q", "10.1002/(sici)1099-0836(199603)5:1<30::aid-bse38>3.0.co;2-q"],
    ["https://doi.org/10.1002/(SICI)1521-3951(199911)216:1<135::AID-PSSB135>3.0.CO;2-%23", "10.1002/(SICI)1521-3951(199911)216:1<135::AID-PSSB135>3.0.CO;2-#"]
  ];
  assert.deepEqual(
    Array.from(api.extractCitations("doi:10.1038/s41586-020-2649-2；10.1126/science.abc1234"), it => it.doi),
    [numpy, "10.1126/science.abc1234"], "；でつないだ2つを2件にする");
  assert.deepEqual(
    Array.from(api.extractCitations("Transformer「Attention Is All You Need」 https://arxiv.org/html/1706.03762 と arXiv:hep-th/9901001"), it => it.doi),
    ["10.48550/arXiv.1706.03762", "10.48550/arXiv.hep-th/9901001"], "arXiv /html/ と旧形式を両方拾い表題を誤紐付けしない");
  assert.equal(api.extractCitations("仕様はv10.2026/clientA-draftを参照。").length, 0, "語の途中の 10. は拾わない");
  assert.equal(api.extractCitations("https://intranet.example/cases/10.1234/ClientA を参照。").length, 0, "社内URLのパスを裸DOIとして拾わない");
  assert.equal(api.extractCitations("https://arxiv.org/html/2403.046921 を参照。").length, 0, "余分な桁のあるarXiv URLを別論文に化けさせない");
  for (const [draftLine, expected] of inText) {
    const found = api.extractCitations(draftLine);
    assert.ok(found.length >= 1, draftLine);
    assert.equal(found[0].doi, expected, draftLine);
    calls.length = 0;
    await api.verifyOne(found[0]);
    assert.ok(calls.length > 0);
    for (const url of calls) {
      const sent = decodeURIComponent(url);
      assert.ok(!/[^\x21-\x7E]/.test(sent), "非ASCIIを送信: " + sent);
      assert.ok(sent.includes(expected), "違う番号を送信: " + sent);
      assert.ok(!/SECRET_|ClientA|Fig\.1/.test(sent), "原稿の注記が送信された: " + sent);
    }
  }
  calls.length = 0;
  const notId = await api.verifyOne({ lineNo: 1, kind: "doi", doi: "10.1038/s41586-020-2649-2を参照します", context: "" });
  assert.equal(calls.length, 0, "DOI の形でない文字列は送らない");
  assert.equal(notId.verdict, unknown);
  assert.ok(!decodeURIComponent(api.buildIssueUrl(notId)).includes("を参照します"), "DOI形式外はIssue下書きにも入れない");
  console.log("PASS 文中のDOI " + (inText.length + 5) + "形で、照会先へ送る文字列は識別子だけ（和文・かっこ・注記・問い合わせ部を含まない）／DOIの形でない文字列は送信0件");
}
console.log("判定 " + (cases.length - failures) + "/" + cases.length);
if (failures) process.exitCode = 1;

