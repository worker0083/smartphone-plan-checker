// お客様に見せる料金表（au・UQ mobile）
// 料金の数字はここに書かない。すべて window.DATA.carrierData（= data/carriers.json）から出す。
// 割引の計算は共通ファイル lib/discounts.js の window.applyDiscounts を使う（料金プラン一覧と同じルール）。
// 読み込みに失敗したとき（lib がない・データがない）は、ボタンを作らないだけで診断画面は普通に動く。
(function () {
  "use strict";
  const D = window.DATA;
  if (!D || !D.carrierData || typeof window.applyDiscounts !== "function") return;
  const CARRIERS = ["au", "uq"].map(id => (D.carrierData.carriers || []).find(c => c.id === id)).filter(Boolean);
  if (!CARRIERS.length) return;

  const STYLE = {
    au: { label: "au", color: "#c2410c", weak: "#fff1e8", line: "#f4a574" },
    uq: { label: "UQ mobile", color: "#1d4ed8", weak: "#e8f0ff", line: "#8fb0f5" },
  };
  const num = n => Number(n).toLocaleString("ja-JP");
  const yen = n => `${num(n)}円`;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  const dateJa = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? `${m[1]}年${+m[2]}月${+m[3]}日` : (s || ""); };

  const state = { tab: "au", home: false, elec: false, lines: 1, card: false, u18: false, camp: false };
  // 通話オプションはプランごと（会社id:プランid → オプションid）。再読み込みしても残るよう sessionStorage に保存
  const CALL_KEY = "rt-calls";
  let calls = {};
  try { calls = JSON.parse(sessionStorage.getItem(CALL_KEY)) || {}; } catch (e) { calls = {}; }
  function setCall(key, id) { calls[key] = id; try { sessionStorage.setItem(CALL_KEY, JSON.stringify(calls)); } catch (e) {} }

  // ── 表示用の文言（データから作る） ──
  function dataText(p) {
    const cap = p.data && p.data.cap_gb;
    const pr = p.price || {};
    if (pr.type === "tiered") {
      return (pr.tiers || []).map(t => t.up_to_gb != null ? `〜${t.up_to_gb}GB` : (cap != null ? `〜${cap}GB` : "無制限")).join("／");
    }
    if (cap == null && p.data && p.data.max_mbps != null) return `最大${p.data.max_mbps < 1 ? Math.round(p.data.max_mbps * 1000) + "kbps" : p.data.max_mbps + "Mbps"}（容量の上限なし）`;
    return cap == null ? "データ無制限" : `データ${cap}GB`;
  }
  function callText(p) {
    const inc = (p.calls || {}).included;
    if (inc === "5min" || inc === "10min") return `${parseInt(inc, 10)}分かけ放題込み`;
    if (inc === "unlimited") return "かけ放題込み";
    return "";
  }
  function eligText(p) {
    const e = p.eligibility;
    if (!e) return "";
    if (e.age_min != null && e.age_max != null) return `${e.age_min}〜${e.age_max}歳向け`;
    if (e.age_min != null) return `${e.age_min}歳以上向け`;
    if (e.age_max != null) return `${e.age_max}歳以下向け`;
    return e.text ? "対象の方向け" : "";
  }
  function periodText(months, startsAfter) {
    if (months) return `${months}か月間`;
    if (startsAfter) return `${startsAfter + 1}か月目以降`;
    return "";
  }
  function summaryText() {
    return [state.home ? "自宅のネット：あり" : "自宅のネット：なし", state.elec ? "auでんき：あり" : "auでんき：なし",
      `家族 ${state.lines === 4 ? "4回線以上" : state.lines + "回線"}`, state.card ? "au PAYカード払い：あり" : "au PAYカード払い：なし",
      state.u18 ? "18歳以下の家族：あり" : "18歳以下の家族：なし",
      state.camp ? "キャンペーン割引：含める" : "キャンペーン割引：含めない"].join("　／　");
  }

  // キャンペーン扱いの割引は計算に入れない。使う量で付く割引は段階（行）に分けて計算する（opts.usage）
  function calcPlan(c, p) {
    const byId = id => (c.discounts || []).find(d => d.id === id);
    const ids = (p.discount_ids || []).filter(id => { const d = byId(id); return d && (d.kind !== "campaign_like" || (state.camp && campEligible(d))); });
    const plan = Object.assign({}, p, { discount_ids: ids });
    return window.applyDiscounts(c, plan, { home: state.home, elec: state.elec, lines: state.lines, card: state.card, u18: state.u18, usage: true, campaign: state.camp });
  }
  // 条件なし・期間つきのキャンペーン扱い割引（トグルで月額に入れられるもの）
  function campEligible(d) { return d && d.kind === "campaign_like" && !(d.conditions || []).length && !d.starts_after_months && !!d.duration_months; }
  function campNames() {
    const out = [];
    CARRIERS.forEach(c => (c.plans || []).filter(p => p.status === "active").forEach(p => (p.discount_ids || []).forEach(id => {
      const d = (c.discounts || []).find(x => x.id === id);
      if (campEligible(d) && !out.includes(d.name)) out.push(d.name);
    })));
    return out;
  }
  function isCampLine(c, name) { return (c.discounts || []).some(d => d.kind === "campaign_like" && d.name === name); }
  // 通話オプション（データの calls と call_options から選ぶ。選択はプランごと）。戻り値 { none:true } / { yen, name, included }
  const SHORT = ["5min", "10min", "15min"];
  const COVER_ORDER = ["5min", "10min", "15min", "60min_month", "unlimited"];
  const callKey = (c, p) => c.id + ":" + p.id;
  function planOpts(c, p) {
    const list = ((p.calls || {}).option_ids || []).map(id => (c.call_options || []).find(o => o.id === id)).filter(Boolean);
    const rank = o => { const i = COVER_ORDER.indexOf(o.covers); return i < 0 ? 99 : i; };
    return list.map((o, i) => [o, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(x => x[0]);
  }
  function callOpt(c, p) {
    const sel = calls[callKey(c, p)];
    if (!sel || sel === "none") return { none: true };
    const o = planOpts(c, p).find(x => x.id === sel);
    return o ? { yen: o.yen, name: o.name, id: o.id } : { none: true };
  }
  function callHtml(c, p) {
    const o = callOpt(c, p);
    if (o.none) return "";
    return `<div class="rt-callopt">＋${esc(o.name)}　${yen(o.yen)}</div>`;
  }
  // 料金のすぐ下に出す「通話」ボタンの行
  function callBtnsHtml(c, p) {
    const opts = planOpts(c, p), inc = callText(p);
    const sel = callOpt(c, p).id || "none";
    const k = callKey(c, p);
    const btn = (id, label) => `<button type="button" class="rt-b rt-cb" data-k="call" data-v="${esc(k + ":" + id)}" aria-pressed="${sel === id}">${label}</button>`;
    if (!opts.length && !inc) return "";
    return `<div class="rt-callrow"><span class="rt-tg-l">通話</span>` + (inc ? `<span class="rt-callinc">${esc(inc)}</span>` : "") +
      btn("none", "なし") + opts.map(o => btn(o.id, `${esc(o.name)} ＋${yen(o.yen)}`)).join("") + `</div>`;
  }
  function conditionOf(c, p, name) {
    const d = (p.discount_ids || []).map(id => (c.discounts || []).find(x => x && x.id === id)).find(x => x && x.name === name);
    return d ? d.condition_text || "" : "";
  }

  function tierLabel(p, t, multi) {
    if (!multi) return "";
    if (t.label) return t.label;
    const cap = p.data && p.data.cap_gb;
    if (t.upTo != null) return `〜${t.upTo}GB`;
    return cap != null ? `〜${cap}GB` : "データ無制限";
  }

  function linesHtml(c, p, r) {
    const tiers = r.tiers;
    const sig = t => JSON.stringify(t.lines.map(l => [l.name, l.yen, l.applied, l.months, l.startsAfter]));
    const same = tiers.every(t => sig(t) === sig(tiers[0]));
    const one = (ls, prefix) => ls.map(l => {
      let per = periodText(l.months, l.startsAfter);
      if (per && isCampLine(c, l.name)) per = `キャンペーン・加入から${per}`;
      const cond = conditionOf(c, p, l.name);
      return `<li class="rt-disc${l.applied ? "" : " rt-off"}"><div class="rt-disc-top"><span class="rt-dn">${prefix ? `<b>${esc(prefix)}</b> ` : ""}${esc(l.name)}</span>` +
        (l.applied ? `<span class="rt-dy">−${yen(l.yen)}</span>` : `<span class="rt-na">未適用</span>`) + `</div>` +
        (!l.applied && l.reason ? `<div class="rt-per">${esc(l.reason)}</div>` : "") +
        (per && l.applied ? `<div class="rt-per">${esc(per)}</div>` : "") +
        (cond ? `<div class="rt-cond">${esc(cond)}</div>` : "") + `</li>`;
    }).join("");
    let html = "";
    if (same) html = one(tiers[0].lines, "");
    else tiers.forEach(t => { if (t.lines.length) html += one(t.lines, tierLabel(p, t, true)); });
    return html ? `<ul class="rt-discs">${html}</ul>` : "";
  }

  function othersHtml(c, p, r) {
    const out = [];
    (p.discount_ids || []).forEach(id => {
      const d = (c.discounts || []).find(x => x.id === id);
      if (!d || d.kind !== "campaign_like") return;
      if (state.camp && campEligible(d)) return;   // 月額に入れているので重ねて書かない
      const a = d.amount || {};
      const amt = a.type === "fixed" && a.yen ? `−${yen(a.yen)}` : "";
      let per = periodText(d.duration_months, d.starts_after_months);
      if (per && d.name.includes(per)) per = "";   // 名前にすでに期間が入っているときは重ねて書かない
      const lt = r && r.tiers[r.tiers.length - 1];
      const use = lt && campEligible(d) && d.duration_months && a.type === "fixed" && a.yen ? `　使うと月 ${yen(Math.max(0, lt.after - a.yen))}` : "";
      out.push(`<li><b>${esc(d.name)}</b>${amt ? `　${amt}` : ""}${per ? `（${esc(per)}）` : ""}${use ? `<b class="rt-use">${use}</b>` : ""}<span class="rt-cond"> ${esc(d.condition_text || "")}</span></li>`);
    });
    const today = new Date().toISOString().slice(0, 10);
    (c.campaigns || []).forEach(k => {
      if (!(k.plan_ids || []).includes(p.id)) return;
      if (k.apply_by && k.apply_by < today) return;
      const b = k.benefit || {};
      const amt = b.type === "monthly_discount" && b.yen ? `−${yen(b.yen)}` : "";
      out.push(`<li><b>${esc(k.name)}</b>${amt ? `　${amt}` : ""}${b.months ? `（${b.months}か月間）` : ""}<span class="rt-cond"> ${esc(k.condition_text || "")}</span></li>`);
    });
    return out.length ? `<div class="rt-others"><div class="rt-others-h">ほかに</div><ul>${out.join("")}</ul></div>` : "";
  }

  // 「家族みんなに付く」タイプの割引（年齢の条件が any_family_member の age 割引）。ある会社だけ説明・合計を出す
  function familyDisc(c) {
    return (c.discounts || []).find(d => d.kind === "age" && (d.conditions || []).some(k => k.type === "age" && k.scope === "any_family_member"));
  }
  function familyPlans(c, d) {
    return (c.plans || []).filter(p => p.status === "active" && (p.discount_ids || []).includes(d.id));
  }
  // 家族割・セット割・支払い割のうち、そのプランに1つも付かない種類（その会社に割引があるものだけ）
  const KIND_ORDER = ["family", "set_home", "payment"];
  function missingKinds(c, p) {
    const all = c.discounts || [];
    const mine = (p.discount_ids || []).map(id => all.find(x => x.id === id)).filter(Boolean);
    return KIND_ORDER.map(k => {
      if (!all.some(d => d.kind === k) || mine.some(d => d.kind === k)) return null;
      return { kind: k, names: all.filter(d => d.kind === k).map(d => d.name).filter((n, i, a) => a.indexOf(n) === i) };
    }).filter(Boolean);
  }
  function countedInFamily(c, p) {
    return (c.discounts || []).some(d => d.kind === "family" && (d.condition_text || "").includes(p.name));
  }
  function notEligHtml(c, p) {
    const miss = missingKinds(c, p);
    if (!miss.length) return "";
    const names = miss.map(m => m.names.join("・")).filter((n, i, a) => a.indexOf(n) === i).join("・");
    const cnt = miss.some(m => m.kind === "family") && countedInFamily(c, p);
    return `<div class="rt-noelig">${esc(names)}の対象外${cnt ? "（家族の回線数には数えられます）" : ""}</div>`;
  }
  // キャンペーン扱いで期間のある割引（コミコミおトク割）と、その続きの割引
  function campaignOf(c, p) {
    const all = (p.discount_ids || []).map(id => (c.discounts || []).find(x => x.id === id)).filter(Boolean).filter(d => d.kind === "campaign_like");
    const main = all.find(d => d.duration_months && (d.amount || {}).type === "fixed" && (d.amount || {}).yen);
    if (!main) return null;
    const cont = all.find(d => d !== main && d.starts_after_months && d.starts_after_months >= main.duration_months && (d.amount || {}).type === "fixed" && (d.amount || {}).yen);
    return { main, cont, yen: main.amount.yen };
  }
  function firstSentence(s) { return String(s || "").split("。")[0].split("、または")[0].replace(/^[0-9]+か月目以降は、/, ""); }
  function familyTotalHtml(c, p, r) {
    if (state.lines < 2) return "";
    const t = r.tiers[r.tiers.length - 1];
    const n = state.lines;
    const applied = t.lines.filter(l => l.applied);
    const limited = applied.filter(l => l.months);
    const lab = r.tiers.length > 1 ? `${t.label || tierLabel(p, t, true)}の月で計算` : "";
    const head = `<div class="rt-fh">家族${n}回線（全員このプランで新しく加入した場合）の合計${lab ? `<span class="rt-cond">（${esc(lab)}）</span>` : ""}</div>`;
    const ex0 = Math.max(0, callOpt(c, p).yen || 0);
    const row = (l, v, sub) => `<div class="rt-fr"><span>${esc(l)}</span><b>月${yen((v + ex0) * n)}</b></div>${sub ? `<div class="rt-cond">${esc(sub)}</div>` : ""}`;
    let body, later = t.after;
    if (limited.length) {
      later = Math.max(0, t.base - applied.filter(l => !l.months).reduce((a, l) => a + l.yen, 0));
      const m = Math.max(...limited.map(l => l.months));
      body = row(`割引中（${m}か月間）`, t.after) + row("割引が終わった後", later);
    } else body = row("毎月", t.after);
    const miss = missingKinds(c, p).find(m => m.kind === "family");
    if (miss) body += `<div class="rt-cond">${esc(miss.names.join("・"))}は付きません${countedInFamily(c, p) ? "（ほかの家族の回線数には数えられます）" : ""}</div>`;
    const cp = campaignOf(c, p);
    if (cp && state.camp) {
      const d = cp.main, k = d.duration_months;
      const others = limited.filter(l => l.name !== d.name).map(l => l.name);
      if (cp.cont) body += row("続きの割引の条件を満たす場合", later - cp.cont.amount.yen, `${firstSentence(cp.cont.condition_text)}：−${yen(cp.cont.amount.yen)}が続く`);
      if (others.length && (d.condition_text || "").includes("加入当月")) body += `<div class="rt-cond">${esc(others.join("・"))}と${esc(d.name)}（キャンペーン・加入から${k}か月間）はほぼ同じ期間（加入月は${esc(d.name)}のみ）</div>`;
    } else if (cp) {
      const d = cp.main, k = d.duration_months;
      const contSub = cp.cont ? `${firstSentence(cp.cont.condition_text)}：−${yen(cp.cont.amount.yen)}が続く` : "";
      let ex = `<div class="rt-fh rt-fh2">＋${esc(d.name)}も使う場合（新しく加入した場合・加入から${k}か月間）</div>`;
      if (limited.length) {
        const ln = limited.map(l => l.name).join("・");
        ex += row("両方の期間中", t.after - cp.yen);
        ex += row("割引がすべて終わった後", later);
        if (cp.cont) ex += row("続きの割引の条件を満たす場合", later - cp.cont.amount.yen, contSub);
        if ((d.condition_text || "").includes("加入当月")) ex += `<div class="rt-cond">${esc(ln)}（${Math.max(...limited.map(l => l.months))}か月間）と${esc(d.name)}（${k}か月間）はほぼ同じ期間（加入月は${esc(d.name)}のみ）</div>`;
      } else {
        ex += row(`${k}か月間`, t.after - cp.yen);
        ex += row("終わった後", later);
        if (cp.cont) ex += row("続きの割引の条件を満たす場合", later - cp.cont.amount.yen, contSub);
      }
      body += ex;
    }
    return `<div class="rt-ftotal">${head}${body}</div>`;
  }
  function familyBoxHtml(c) {
    const d = familyDisc(c);
    if (!d) return "";
    const ag = (d.conditions || []).find(k => k.type === "age" && k.scope === "any_family_member");
    const names = familyPlans(c, d).map(p => p.name);
    if (!names.length) return "";
    const yenv = (d.amount || {}).yen;
    const mo = d.duration_months;
    const age = ag.min != null && ag.max != null ? `${ag.min}〜${ag.max}歳` : ag.max != null ? `${ag.max}歳以下` : `${ag.min}歳以上`;
    const isNew = (d.conditions || []).some(k => k.type === "new_subscription");
    const all = c.discounts || [];
    const ovr = (d.overrides || []).map(id => all.find(x => x.id === id)).filter(Boolean).map(x => x.name);
    const comb = [];
    familyPlans(c, d).forEach(p => (p.discount_ids || []).forEach(id => {
      const x = all.find(y => y.id === id);
      if (x && (x.kind === "family" || x.kind === "set_home") && !(d.overrides || []).includes(id) && !(d.not_combinable_with || []).includes(id) && !(x.not_combinable_with || []).includes(d.id) && !comb.includes(x.name)) comb.push(x.name);
    }));
    const items = [
      `<b>対象：</b>${age}のお子さまが ${esc(names.join("・"))} に${isNew ? "新しく加入" : "加入"}（乗り換え・新規・プラン変更）`,
      `<b>お子さまだけでなく、</b>同じ家族セット割グループで<b>${isNew ? "新しく加入したご家族も" : "ご家族も"}</b> 1人 −${yen(yenv)}${mo ? ` × ${mo}か月` : ""}${isNew ? "（以前から使っているご家族は対象外）" : ""}`,
      mo ? `<b>${mo}か月間の割引が終わると</b>、割引なしの料金に戻ります` : "",
      ovr.length ? `<b>${esc(ovr.join("・"))}とは重なりません</b>（${esc(d.name)}が優先）` : "",
      comb.length ? `${esc(comb.join("・"))}とは一緒に使えます` : "",
    ].filter(Boolean);
    return `<div class="rt-fbox${state.u18 ? " rt-fbox-on" : ""}"><div class="rt-fbox-h">${esc(d.name)}（家族の場合）${state.u18 ? `<span class="rt-fbox-st">いま反映中</span>` : ""}</div>` +
      `<ul>${items.map(i => `<li>${i}</li>`).join("")}</ul>` +
      `<div class="rt-cond">${esc(d.condition_text || "")}</div></div>`;
  }

  function cardHtml(c, p, sty) {
    const r = calcPlan(c, p);
    const multi = r.tiers.length > 1;
    const discounted = r.tiers.some(t => t.after !== t.base);
    const call = callText(p), el = eligText(p);
    const co = callOpt(c, p), cy = Math.max(0, co.yen || 0);
    const rows = r.tiers.map(t => {
      const lab = tierLabel(p, t, multi);
      const ch = t.after !== t.base;
      return `<div class="rt-prow">${lab ? `<span class="rt-tl">${esc(lab)}</span>` : ""}` +
        `<span class="rt-after">${num(t.after + cy)}<small>円</small></span>` +
        (ch ? `<span class="rt-list">定価 <s>${yen(t.base + cy)}</s></span>` : "") + `</div>`;
    }).join("");
    return `<article class="rt-card" style="--c:${sty.color};--w:${sty.weak};--l:${sty.line}">` +
      `<h3 class="rt-name">${esc(p.name)}</h3>` +
      `<div class="rt-tags"><span class="rt-tag">${esc(dataText(p))}</span>` +
      (call ? `<span class="rt-tag">${esc(call)}</span>` : "") + (el ? `<span class="rt-tag rt-tag-el">${esc(el)}</span>` : "") + `</div>` +
      `<div class="rt-pricebox"><div class="rt-plabel">${discounted ? "あなたの月額（割引後）" : "月額（定価）"}</div>${rows}</div>` + callBtnsHtml(c, p) +
      familyTotalHtml(c, p, r) + notEligHtml(c, p) + linesHtml(c, p, r) + callHtml(c, p) + othersHtml(c, p, r) + `</article>`;
  }

  function oldest(list) {
    const ds = list.filter(Boolean).sort();
    return ds[0] || "";
  }
  function sectionHtml(c) {
    const sty = STYLE[c.id];
    const plans = (c.plans || []).filter(p => p.status === "active");
    const checked = oldest(plans.map(p => p.checked_at));
    return `<section class="rt-sec" data-c="${c.id}" ${state.tab === c.id ? "" : "data-hidden"} style="--c:${sty.color};--w:${sty.weak}">` +
      `<h2 class="rt-sech">${esc(sty.label)}</h2>` +
      familyBoxHtml(c) + `<div class="rt-grid">${plans.map(p => cardHtml(c, p, sty)).join("")}</div>` +
      `<p class="rt-foot">${esc(sty.label)}　確認日：${esc(dateJa(c.checked_at))}（プランごとの確認日は最も古いもので${esc(dateJa(checked))}）` +
      `　出典：<a href="${esc(c.source_url)}" target="_blank" rel="noopener">${esc(c.source_url)}</a></p></section>`;
  }

  // ── 画面 ──
  const css = `
#rt-overlay{position:fixed;inset:0;z-index:2000;background:#fffdfa;color:#1d2330;overflow:auto;-webkit-overflow-scrolling:touch;font-size:18px;line-height:1.5;font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
#rt-overlay[hidden]{display:none}
#rt-overlay *{box-sizing:border-box}
#rt-overlay button{width:auto;font-family:inherit}
html.rt-lock,html.rt-lock body{overflow:hidden}
#rt-open{border-color:#c2410c;background:#fff1e8;color:#9a3412;width:auto}
.rt-wrap{max-width:1180px;margin:0 auto;padding:12px 16px 40px}
.rt-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.rt-title{font-size:26px;margin:0;font-weight:800}
.rt-close{min-height:48px;padding:0 20px;font-size:18px;font-weight:800;border-radius:12px;border:2px solid #6b7280;background:#fff;color:#1d2330;cursor:pointer}
.rt-tabs{display:flex;gap:10px;margin:12px 0}
.rt-tab{flex:1;min-height:56px;font-size:22px;font-weight:800;border-radius:12px;border:3px solid var(--c);background:#fff;color:var(--c);cursor:pointer}
.rt-tab[aria-selected=true]{background:var(--c);color:#fff}
.rt-toggles{display:flex;flex-wrap:wrap;gap:8px 20px;padding:12px;border:2px solid #e3e6eb;border-radius:14px;background:#fff}
.rt-tg{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rt-tg-l{font-weight:800;font-size:18px;margin-right:2px}
.rt-btns{display:inline-flex;gap:6px}
.rt-b{min-height:52px;min-width:56px;padding:0 14px;font-size:18px;font-weight:700;border-radius:10px;border:2px solid #9ca3af;background:#fff;color:#374151;cursor:pointer}
.rt-b[aria-pressed=true]{background:#1d2330;border-color:#1d2330;color:#fff}
.rt-summary{margin:10px 0 4px;font-size:18px;font-weight:700;color:#374151}
.rt-sec[data-hidden]{display:none}
.rt-sech{font-size:30px;font-weight:800;margin:14px 0 10px;color:var(--c);border-bottom:4px solid var(--c);padding-bottom:4px}
.rt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px}
.rt-card{border:3px solid var(--l);border-top:8px solid var(--c);border-radius:14px;background:#fff;padding:14px 16px;break-inside:avoid;page-break-inside:avoid;min-width:0}
.rt-name{font-size:24px;margin:0 0 6px;font-weight:800;color:var(--c);line-height:1.3}
.rt-tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.rt-tag{background:var(--w);color:#1d2330;font-weight:700;font-size:18px;border-radius:8px;padding:2px 10px}
.rt-tag-el{background:#fef3c7}
.rt-pricebox{background:var(--w);border-radius:10px;padding:8px 12px;margin-bottom:8px}
.rt-plabel{font-size:18px;font-weight:700;color:#374151}
.rt-prow{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;padding:2px 0}
.rt-tl{font-size:18px;font-weight:700;min-width:5.5em}
.rt-after{font-size:40px;font-weight:800;color:var(--c);line-height:1.2;font-variant-numeric:tabular-nums}
.rt-after small{font-size:20px;font-weight:700;margin-left:2px}
.rt-list{font-size:18px;color:#4b5563}
.rt-discs{list-style:none;margin:6px 0 0;padding:0}
.rt-disc{border-top:1px solid #e3e6eb;padding:6px 0}
.rt-disc-top{display:flex;justify-content:space-between;gap:8px;font-size:18px;font-weight:700}
.rt-dy{color:#15803d;white-space:nowrap}
.rt-na{color:#6b7280;white-space:nowrap;border:1px solid #9ca3af;border-radius:6px;padding:0 8px;font-size:16px}
.rt-off .rt-dn{color:#6b7280;text-decoration:line-through}
.rt-per{font-size:16px;font-weight:700;color:#92400e}
.rt-cond{font-size:16px;color:#4b5563;font-weight:400}
.rt-others{margin-top:8px;border-top:2px dashed #cbd5e1;padding-top:6px}
.rt-others-h{font-weight:800;font-size:16px;color:#4b5563}
.rt-others ul{margin:2px 0 0;padding-left:1.1em;font-size:16px}
.rt-others li{margin-bottom:2px}
.rt-fbox{margin:0 0 12px;padding:10px 14px;border:2px solid #cbd5e1;border-radius:12px;background:#f8fafc;font-size:18px}
.rt-fbox-on{border-color:var(--c);background:var(--w);border-width:3px}
.rt-fbox-h{font-weight:800;font-size:20px;color:var(--c)}
.rt-fbox-st{margin-left:10px;font-size:16px;background:var(--c);color:#fff;border-radius:8px;padding:1px 10px}
.rt-fbox ul{margin:4px 0;padding-left:1.2em}
.rt-fbox li{margin-bottom:2px}
.rt-ftotal{margin:8px 0 0;padding:6px 10px;border:2px solid var(--l);border-radius:10px;background:#fff}
.rt-fh{font-weight:800;font-size:17px}
.rt-fh2{margin-top:8px;padding-top:6px;border-top:1px dashed #cbd5e1}
.rt-noelig{margin:6px 0 0;font-size:16px;font-weight:700;color:#6b7280}
.rt-use{color:#15803d}
.rt-callopt{margin:6px 0 0;font-size:18px;font-weight:700;color:#1d2330;border-top:1px solid #e3e6eb;padding-top:6px}
.rt-callrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 8px}
.rt-callinc{background:var(--w);font-weight:800;font-size:18px;border-radius:8px;padding:2px 10px}
.rt-cb{min-height:48px;min-width:0;max-width:100%;text-align:left;line-height:1.3;padding:4px 12px}
.rt-fr{display:flex;justify-content:space-between;gap:8px;font-size:18px;font-weight:700}
.rt-fr b{font-size:22px;color:var(--c);font-variant-numeric:tabular-nums}
.rt-note{margin:14px 0 4px;font-size:16px;color:#374151;font-weight:700}
.rt-foot{margin:10px 0 0;font-size:14px;color:#4b5563;word-break:break-all}
@media (max-width:700px){.rt-title{font-size:22px}.rt-after{font-size:34px}.rt-b{min-width:48px;padding:0 10px}}
@media print{
 @page{size:A4;margin:10mm}
 html.rt-lock,html.rt-lock body{overflow:visible}
 body>*:not(#rt-overlay){display:none!important}
 #rt-overlay{position:static;overflow:visible;background:#fff;font-size:12px}
 .rt-cb[aria-pressed=false]{display:none!important}
 .rt-cb{border:0;background:none;color:#1d2330;padding:0;min-height:0;font-size:11px}
 .rt-callrow{margin:0 0 4px;gap:4px}
 .rt-close,.rt-tabs,.rt-toggles,#rt-open{display:none!important}
 .rt-sec[data-hidden]{display:block}
 .rt-wrap{max-width:none;padding:0}
 .rt-title{font-size:18px}.rt-sech{font-size:18px;margin:8px 0 6px}
 .rt-grid{grid-template-columns:repeat(2,1fr);gap:8px}
 .rt-card{border-width:2px;border-top-width:5px;padding:6px 8px}
 .rt-name{font-size:14px}.rt-tag{font-size:11px}.rt-plabel,.rt-tl,.rt-list,.rt-disc-top{font-size:11px}
 .rt-after{font-size:20px}.rt-after small{font-size:12px}.rt-cond,.rt-per,.rt-others ul,.rt-others-h,.rt-note{font-size:9px}
 .rt-foot{font-size:9px}
 .rt-sec{break-after:page;page-break-after:always}.rt-sec:last-of-type{break-after:auto;page-break-after:auto}
 *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}`;
  const st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  const ov = document.createElement("div");
  ov.id = "rt-overlay";
  ov.hidden = true;
  ov.setAttribute("role", "dialog");
  ov.setAttribute("aria-modal", "true");
  ov.setAttribute("aria-label", "料金表（au・UQ）");
  document.body.appendChild(ov);

  function toggleHtml(label, key, opts, small) {
    return `<div class="rt-tg"><span class="rt-tg-l">${label}</span>${small ? `<span class="rt-cond">${esc(small)}</span>` : ""}<span class="rt-btns">` +
      opts.map(o => `<button type="button" class="rt-b" data-k="${key}" data-v="${o[0]}" aria-pressed="${String(state[key]) === String(o[0])}">${o[1]}</button>`).join("") +
      `</span></div>`;
  }
  function render() {
    const keep = ov.scrollTop;
    const focusKey = document.activeElement && ov.contains(document.activeElement) ? document.activeElement.getAttribute("data-k") + "|" + document.activeElement.getAttribute("data-v") + "|" + (document.activeElement.getAttribute("data-tab") || "") : "";
    ov.innerHTML = `<div class="rt-wrap">` +
      `<div class="rt-top"><h1 class="rt-title">料金表（au・UQ mobile）</h1><button type="button" class="rt-close" id="rt-close">閉じる ✕</button></div>` +
      `<div class="rt-tabs" role="tablist">` + CARRIERS.map(c => `<button type="button" role="tab" class="rt-tab" data-tab="${c.id}" aria-selected="${state.tab === c.id}" style="--c:${STYLE[c.id].color}">${esc(STYLE[c.id].label)}</button>`).join("") + `</div>` +
      `<div class="rt-toggles">` +
      toggleHtml("自宅のネット", "home", [[false, "なし"], [true, "あり"]]) +
      toggleHtml("でんき（auでんき）", "elec", [[false, "なし"], [true, "あり"]]) +
      toggleHtml("家族の回線数", "lines", [[1, "1"], [2, "2"], [3, "3"], [4, "4以上"]]) +
      toggleHtml("au PAYカード払い", "card", [[false, "なし"], [true, "あり"]]) +
      toggleHtml("18歳以下の家族", "u18", [[false, "なし"], [true, "あり"]]) +
      (campNames().length ? toggleHtml("キャンペーン割引", "camp", [[false, "含めない"], [true, "含める"]], `対象：${campNames().join("・")}`) : "") +
      `</div>` +
      `<p class="rt-summary">お客様の条件：${esc(summaryText())}（1回線あたりの月額・税込）</p>` +
      CARRIERS.map(sectionHtml).join("") +
      `<p class="rt-note">表示は条件をすべて満たした場合の目安です。割引の条件は公式サイト・店頭でご確認ください。</p>` +
      `</div>`;
    ov.scrollTop = keep;
    if (focusKey) {
      const [k, v, t] = focusKey.split("|");
      const el = t ? ov.querySelector(`[data-tab="${t}"]`) : ov.querySelector(`[data-k="${k}"][data-v="${v}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  ov.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "rt-close") return close();
    if (b.dataset.tab) { state.tab = b.dataset.tab; return render(); }
    if (b.dataset.k) {
      const k = b.dataset.k, v = b.dataset.v;
      if (k === "call") { const i = v.lastIndexOf(":"); setCall(v.slice(0, i), v.slice(i + 1)); return render(); }
      state[k] = k === "lines" ? +v : v === "true";
      render();
    }
  });

  let opener = null;
  function open(btn) {
    opener = btn;
    render();
    ov.hidden = false;
    document.documentElement.classList.add("rt-lock");
    ov.scrollTop = 0;
    const c = ov.querySelector("#rt-close");
    if (c) c.focus({ preventScroll: true });
  }
  function close() {
    ov.hidden = true;
    document.documentElement.classList.remove("rt-lock");
    if (opener) opener.focus({ preventScroll: true });
  }
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !ov.hidden) { e.preventDefault(); close(); } });

  // ボタン（料金プラン一覧リンクの隣）
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "rt-open";
  btn.className = "hdr-btn";
  btn.textContent = "料金表（au・UQ）";
  btn.addEventListener("click", () => open(btn));
  const link = document.querySelector('header.top a[href="../plans/"]');
  if (link && link.parentNode) link.parentNode.insertBefore(btn, link.nextSibling);
  else { const v = document.querySelector("header.top .ver"); if (v) v.appendChild(btn); else return; }
})();
