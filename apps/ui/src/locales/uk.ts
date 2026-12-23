// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Спробувати ще раз',
  cancel: 'Скасувати',
  keep: 'Залишити',
  remove: 'Вилучити',
  removeAsk: 'Вилучити…',
  removeOne: 'Вилучити {{name}}',
  copy: 'Копіювати',
  copied: 'Скопійовано',
  done: 'Готово',
  save: 'Зберегти',
  oneMoment: 'Хвилинку…',
  cannotOpen: 'Не вдалося відкрити цю сторінку',
  preferences: {
    title: 'Мова й кольори',
    where: 'Зберігається лише в цьому браузері.',
    language: 'Мова',
    browser: 'Як у браузері: {{language}}',
    colours: 'Кольори',
    system: 'Як у системі',
    dark: 'Темні',
    light: 'Світлі',
    darkThemes: 'Коли темно',
    lightThemes: 'Коли світло',
  },
  notes: { red: 'Небезпечно:', amber: 'Могло б бути суворіше:', how: 'Як це виправити' },
  qrCode: 'QR-код тексту нижче',
  targets: {
    allowed: 'Дозволено',
    asks: 'Застосунок просить про це',
    refuse: 'Відхилити',
    refuseOne: 'Відхилити {{address}}',
    allow: 'Дозволити',
    allowOne: 'Дозволити {{address}}',
    askEach: 'Питати про кожну адресу',
    askEachFor: 'Знову питати для {{app}}',
    any: 'Дозволити будь-яку адресу…',
    anyFor: 'Дозволити будь-яку адресу для {{app}}',
    anyMeans:
      'Застосунок зможе звертатися до будь-якої адреси в інтернеті, не питаючи вас. Помилка в ньому може надіслати будь-кому те, що він знає.',
    allowAll: 'Дозволити всі',
  },
  errors: {
    unreachable: 'Сервер недоступний. Спробуйте ще раз за мить.',
    unexpected_answer: 'Сервер відповів не так, як очікувалося. Спробуйте ще раз за мить.',
    internal: 'Щось пішло не так. Перезавантажте сторінку й спробуйте ще раз.',
  },
} satisfies Messages<typeof en>;
