# auデータ追加（2026-12-12、クロ）

実装チームからの依頼（2026-12-11照合）への対応。au公式で確認済み（2026-12-12）。

## 追加・変更

1. **1GB以下の月の割引** `au_low1`（kind "usage"、−1,650円、data_usage_max 1）を新設し、`max_plus`（使い放題MAX＋ 5G/4G）と `valuelink`（auバリューリンクプラン）の discount_ids に追加。旧プランの `au_max_low3`（3GB以下）とは別割引。
   出典: https://www.au.com/mobile/charge/smartphone/plan/ （一覧に「月のデータ利用量合計1GB以下の場合1,650円割引」と明記）
2. **U12バリュープラン** `u12_value` を追加。月額1,870円、送受信最大300kbps・容量上限なし、申込時5〜12歳（13歳以降も継続可）。
   - 割引は `au_u12_family`（U12家族割 −1,100円、家族が対象プランで同一グループが条件）と `au_pay_card`（−220円、表に追加）。
   - 家族割プラス・auスマートバリューは割引もカウントも対象外。
   - 公式支払い例（U12家族割＋カード＝550円）を examples に追加。
   出典: https://www.au.com/mobile/charge/smartphone/plan/u12value/ 、提供条件書 https://www.kddi.com/extlib/files/corporate/kddi/kokai/keiyaku_yakkan/pdf/u12value.pdf
3. **シニアバリュープラン** `senior_value` を追加。月額4,048円、5GB、5分／回かけ放題つき、申込時60歳以上。
   - 割引は `au_smartvalue`（−1,100円、表に追加）と `au_pay_card`（−220円、表に追加）。家族割プラスはカウントのみで割引なし。
   - 通話定額2はシニア向け1,100円のため、call_options に `au_call_unlimited_senior` を新設。
   - 公式支払い例（スマートバリュー＋カード＝2,728円）を examples に追加。
   出典: https://www.au.com/mobile/charge/smartphone/plan/seniorvalue/
4. **U18バリュープラン** notes に「23歳になる月の翌月以降は3GB以下でも上の料金」を追記。

## パックプラン・マネ活2について（判断）

今回は収録しません。理由：パックは「基本プラン＋エンタメ」の組み合わせで、使い放題MAX＋／バリューリンクそれぞれに6パック＋マネ活2系があり、入れると14件以上増えて提案画面が重くなります。お客様向け料金表では、基本プランの行に「各パック・マネ活2あり」と注記する形を想定し、`max_plus` と `valuelink` の notes にその旨を入れました。料金表でパックの金額まで出したい場合は、必要なパックを教えてください。公式で確認して追加します。

## 検証

`tools/validate_data.py` 実行済み：プラン71件、公式の支払い例52件一致、エラーなし。
