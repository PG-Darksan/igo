# 幽玄囲碁 — CPU囲碁対局 Web サイト

ブラウザだけですぐに CPU と本格対局できる囲碁 Web アプリです（ビルド不要・純粋 HTML / CSS / ES Modules）。

**公開 URL (GitHub Pages):** https://pg-darksan.github.io/igo/

## 主な機能

- **3種類の盤サイズ**: 9路盤（すぐ遊べる標準）・13路盤・19路盤
- **4段階の CPU AI（Web Worker 非同期思考）**:
  - **入門 (Lv.1)**: ルールを覚えた方向け
  - **初級 (Lv.2)**: アタリ・捕獲・局所形を読む戦術思考
  - **中級 (Lv.3)**: UCT + RAVE モンテカルロ木探索 (MCTS)
  - **上級 (Lv.4)**: 深い 2-ply UCT + RAVE 探索と戦術プレイアウト
- **本格囲碁ルール完全対応**: アゲハマ捕獲、自殺手禁止、コウ・スーパーコウ禁止、置き石（2子〜9子）、コミ（互先 6.5目／置碁 0.5目）
- **整地・地合い計算**: 2連続パスで自動死石判定付きの整地フェーズに移行。盤上の石をクリックして生死調整でき、日本ルールおよび中国ルール参考値で終局計算
- **対局サポート**: ヒント（AI推奨手＋理由表示）、リアルタイム形勢判断＆地合いヒートマップ、待った、誤タップ防止（2段階確認着手）、座標／手数表示、盤面木目切替（本榧・新桂・玄石）、Web Audio 合成によるリアルな碁石打音
- **終局後の棋譜振り返り & SGF 保存**: 1手ずつ盤面再生・標準 SGF 形式でのダウンロード
- **来客数カウンター**: 累計来客数・本日（日本時間 JST）の来客数・あなたの戦績／訪問回数をリアルタイム表示（同一セッション内のリロードは重複カウント防止）
- **HisatorNotebook PR バナー**: [hisator-notebook.com](https://hisator-notebook.com/) への公式アイコン付き広告バナーおよびヘッダー PR リンクを掲載

## 来客数カウンターのカスタマイズ（任意）

デフォルトでは無料・登録不要の公開カウンター API（`countapi.mileshilliard.com`＋自動フェイルオーバー `abacus.jasoncameron.dev`）を使用しています。  
自前の Cloudflare Worker 等（例: `api.hisator-notebook.com`）へ接続したい場合は、`index.html` でスクリプト読み込み前に以下を設定するだけで切り替えられます。

```html
<script>
  window.IGO_VISITOR_API = 'https://api.hisator-notebook.com/site/visits';
</script>
```

## ローカル実行・テスト

```bash
# ルールエンジン＆AIベンチマークテスト
node tests/engine-ai.test.mjs

# 簡易HTTPサーバーでプレビュー
python3 -m http.server 8080
```
