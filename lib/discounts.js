// 割引の計算（料金プラン一覧 plans/ と 料金診断 au-uq/ の共通ファイル）。料金の数字は持たず、data/carriers.json の割引の定義だけを読む
(function () {
"use strict";
// ── 割引の計算（描画とは分けてあり、window.applyDiscounts でテストから呼べる） ──
// opts: { home, elec, lines(1〜4), card, u18, usage } → { tiers:[{label(opts.usage のときだけ), gb, upTo, base, after, lines:[{name, yen, months, startsAfter, applied, reason}]}] }
function condsFind(conds, type) {
  const out = [];
  (conds || []).forEach(k => {
    if (!k) return;
    if (k.type === type) out.push(k);
    if (Array.isArray(k.of)) out.push(...condsFind(k.of, type));
    if (Array.isArray(k.any_of)) out.push(...condsFind(k.any_of, type));
  });
  return out;
}
function discountYen(d, plan, lines) {
  const a = d.amount || {};
  const pick = rows => { const r = (rows || []).filter(x => x.min_lines <= lines); return r.length ? Math.max(...r.map(x => x.yen)) : 0; };
  if (a.type === "fixed") return d.kind === "family" ? (lines >= 2 ? a.yen : 0) : (a.yen || 0);
  if (a.type === "by_plan") return (a.table && a.table[plan.id]) || 0;
  if (a.type === "by_lines") return pick(a.table);
  if (a.type === "by_plan_lines") return pick(a.table && a.table[plan.id]);
  return 0;
}
function usageOk(d, gb) {
  return (d.conditions || []).every(k => {
    if (k.type === "data_usage_max") return gb <= k.max;
    if (k.type === "data_usage_min") return gb > k.min;
    return true;
  });
}
function wanted(d, o) {
  if (d.kind === "set_home") return !!o.home || (!!o.elec && condsFind(d.conditions, "electricity").length > 0);
  if (d.kind === "set_electricity") return !!o.elec;
  if (d.kind === "family") return o.lines >= 2;
  if (d.kind === "payment") return !!o.card;
  if (d.kind === "age") return !!o.u18;
  if (d.kind === "usage") return true;
  if (d.kind === "campaign_like") return !!o.campaign && !(d.conditions || []).length && !d.starts_after_months;   // キャンペーン扱いは呼び出し側が campaign:true にしたときだけ
  return false;
}
function planTiers(plan, all, useUsage) {
  const pr = plan.price || {};
  const top = plan.toppings && plan.toppings.length;
  if (top) return [{ gb: null, upTo: null, base: pr.yen || 0, noDisc: true }];
  if (pr.type === "tiered") {
    let prev = null;
    return pr.tiers.map(t => {
      // 上限なしの段階：容量が無制限なら 9999、上限があるならその上限（なければ前の段階+1）
      const cap = plan.data && plan.data.cap_gb;
      const gb = t.up_to_gb != null ? t.up_to_gb : (cap == null ? 9999 : Math.max(cap, prev != null ? prev + 1 : 0));
      if (t.up_to_gb != null) prev = t.up_to_gb;
      return { gb, upTo: t.up_to_gb, base: t.yen };
    });
  }
  if (pr.type === "metered") return [{ gb: pr.included_gb, upTo: null, base: pr.base_yen }];
  const cap = plan.data && plan.data.cap_gb;
  const ths = [];
  (plan.discount_ids || []).forEach(id => {
    const d = (all || []).find(x => x.id === id);
    if (d && d.kind === "usage") (d.conditions || []).forEach(k => { if (k.type === "data_usage_max") ths.push(k.max); });
  });
  // opts.usage のときは、容量より小さい上限だけで分け、段階にラベル（5GB以下の月 など）を付ける
  const sorted = [...new Set(ths)].sort((a, b) => a - b).filter(g => !useUsage || cap == null || g < cap);
  const tiers = sorted.map(g => ({ gb: g, upTo: g, base: pr.yen }));
  tiers.push({ gb: cap == null ? 9999 : cap, upTo: null, base: pr.yen });
  if (useUsage && sorted.length) {
    tiers.forEach((t, i) => {
      const prev = i > 0 ? sorted[i - 1] : null;
      if (i < sorted.length) t.label = prev == null ? `${t.upTo}GB以下の月` : `${prev}GB超〜${t.upTo}GB`;
      else t.label = cap != null ? `${prev}GB超〜${cap}GB` : `${prev}GB超`;
    });
  }
  return tiers;
}
function applyDiscounts(carrier, plan, opts) {
  const o = Object.assign({ home: false, elec: false, lines: 1, card: false, u18: false }, opts || {});
  const all = carrier.discounts || [];
  const ids = plan.discount_ids || [];
  const tiers = planTiers(plan, all, !!o.usage).map(t => {
    const res = { gb: t.gb, upTo: t.upTo, base: t.base, after: t.base, lines: [] };
    if (o.usage && t.label) res.label = t.label;
    if (t.noDisc) return res;
    const cands = ids.map(id => all.find(d => d.id === id)).filter(d => d && wanted(d, o) && usageOk(d, t.gb))
      .map(d => ({ d, yen: discountYen(d, plan, o.lines) })).filter(x => x.yen > 0)
      .sort((a, b) => b.yen - a.yen);
    const overriddenBy = {};
    cands.forEach(({ d }) => (d.overrides || []).forEach(id => { overriddenBy[id] = d.name; }));
    const adopted = [];
    cands.forEach(({ d, yen }) => {
      const clash = !!overriddenBy[d.id] || adopted.some(x => (d.exclusive_group && x.exclusive_group === d.exclusive_group) ||
        (d.not_combinable_with || []).includes(x.id) || (x.not_combinable_with || []).includes(d.id));
      const line = { name: d.name, yen, months: d.duration_months || null, startsAfter: d.starts_after_months || null, applied: !clash, reason: clash ? (overriddenBy[d.id] ? `${overriddenBy[d.id]}が優先されるため未適用` : "併用不可で未適用") : "" };
      if (!clash) adopted.push(d);
      res.lines.push(line);
    });
    res.after = Math.max(0, t.base - res.lines.filter(l => l.applied).reduce((s, l) => s + l.yen, 0));
    return res;
  });
  return { tiers };
}
window.applyDiscounts = applyDiscounts;
})();
