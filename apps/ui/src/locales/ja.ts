// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'もう一度試す',
  cancel: 'キャンセル',
  keep: '残す',
  remove: '削除',
  removeAsk: '削除…',
  removeOne: '{{name}} を削除',
  copy: 'コピー',
  copied: 'コピーしました',
  done: '完了',
  save: '保存',
  oneMoment: '少々お待ちください…',
  cannotOpen: 'このページを開けませんでした',
  preferences: {
    title: '言語と色',
    where: 'このブラウザーにだけ保存されます。',
    language: '言語',
    browser: 'ブラウザーに合わせる：{{language}}',
    colours: '色',
    system: 'システムに合わせる',
    dark: 'ダーク',
    light: 'ライト',
    darkThemes: '暗いとき',
    lightThemes: '明るいとき',
  },
  notes: { red: '安全ではありません：', amber: 'より厳しくできます：', how: '直し方' },
  qrCode: '下のテキストの QR コード',
  targets: {
    allowed: '許可済み',
    asks: 'アプリが求めています',
    refuse: '断る',
    refuseOne: '{{address}} を断る',
    allow: '許可',
    allowOne: '{{address}} を許可',
    askEach: 'アドレスごとに確認する',
    askEachFor: '{{app}} でまた確認する',
    any: 'すべてのアドレスを許可…',
    anyFor: '{{app}} にすべてのアドレスを許可',
    anyMeans:
      'アプリは、確認なしにインターネット上のどのアドレスにも接続できるようになります。アプリに誤りがあると、アプリの知っていることが誰にでも送られるおそれがあります。',
    allowAll: 'すべて許可',
  },
  errors: {
    unreachable: 'サーバーに接続できません。しばらくしてからもう一度お試しください。',
    unexpected_answer:
      'サーバーから予期しない応答がありました。しばらくしてからもう一度お試しください。',
    internal: '問題が発生しました。ページを読み込み直して、もう一度お試しください。',
  },
} satisfies Messages<typeof en>;
