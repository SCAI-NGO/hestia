// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: '다시 시도',
  cancel: '취소',
  keep: '유지',
  remove: '제거',
  removeAsk: '제거…',
  removeOne: '{{name}} 제거',
  copy: '복사',
  copied: '복사됨',
  done: '완료',
  save: '저장',
  oneMoment: '잠시만요…',
  cannotOpen: '이 페이지를 열 수 없어요',
  preferences: {
    title: '언어와 색상',
    where: '이 브라우저에만 저장돼요.',
    language: '언어',
    browser: '브라우저 설정: {{language}}',
    colours: '색상',
    system: '시스템 설정',
    dark: '어둡게',
    light: '밝게',
    darkThemes: '어두울 때',
    lightThemes: '밝을 때',
  },
  notes: { red: '안전하지 않아요:', amber: '더 엄격하게 할 수 있어요:', how: '해결 방법' },
  qrCode: '아래 텍스트의 QR 코드',
  targets: {
    allowed: '허용됨',
    asks: '앱이 요청했어요',
    refuse: '거절',
    refuseOne: '{{address}} 거절',
    allow: '허용',
    allowOne: '{{address}} 허용',
    askEach: '주소마다 물어보기',
    askEachFor: '{{app}}: 다시 물어보기',
    any: '모든 주소 허용…',
    anyFor: '{{app}}: 모든 주소 허용',
    anyMeans:
      '앱이 묻지 않고 인터넷의 모든 주소를 호출할 수 있게 돼요. 앱에 오류가 있으면 앱이 아는 내용이 누구에게나 전송될 수 있어요.',
    allowAll: '모두 허용',
  },
  errors: {
    unreachable: '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
    unexpected_answer: '서버가 예상과 다르게 응답했어요. 잠시 후 다시 시도해 주세요.',
    internal: '문제가 생겼어요. 페이지를 새로고침하고 다시 시도해 주세요.',
  },
} satisfies Messages<typeof en>;
