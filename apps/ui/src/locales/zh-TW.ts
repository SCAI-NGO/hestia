// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: '再試一次',
  cancel: '取消',
  keep: '保留',
  remove: '移除',
  removeAsk: '移除…',
  removeOne: '移除 {{name}}',
  copy: '複製',
  copied: '已複製',
  done: '完成',
  save: '儲存',
  oneMoment: '請稍候…',
  cannotOpen: '無法開啟此頁面',
  preferences: {
    title: '語言與顏色',
    where: '只保存在這個瀏覽器。',
    language: '語言',
    browser: '依瀏覽器設定：{{language}}',
    colours: '顏色',
    system: '依系統設定',
    dark: '深色',
    light: '淺色',
    darkThemes: '環境暗時',
    lightThemes: '環境亮時',
  },
  notes: { red: '不安全：', amber: '可以更嚴格：', how: '如何修正' },
  qrCode: '下方文字的 QR code',
  targets: {
    allowed: '已允許',
    asks: '應用程式要求這個',
    refuse: '拒絕',
    refuseOne: '拒絕 {{address}}',
    allow: '允許',
    allowOne: '允許 {{address}}',
    askEach: '每個位址都問我',
    askEachFor: '對 {{app}} 重新詢問',
    any: '允許任何位址…',
    anyFor: '允許 {{app}} 使用任何位址',
    anyMeans:
      '應用程式之後可以連到網際網路上的每個位址，不會再問你。它若有錯誤，可能把它知道的內容傳給任何人。',
    allowAll: '全部允許',
  },
  errors: {
    unreachable: '無法連上伺服器。請稍後再試。',
    unexpected_answer: '伺服器的回應不如預期。請稍後再試。',
    internal: '發生問題。請重新載入頁面後再試。',
  },
} satisfies Messages<typeof en>;
