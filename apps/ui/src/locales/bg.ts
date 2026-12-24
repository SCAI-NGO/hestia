// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Опитай отново',
  cancel: 'Отказ',
  keep: 'Остави',
  remove: 'Премахни',
  removeAsk: 'Премахни…',
  removeOne: 'Премахни {{name}}',
  copy: 'Копирай',
  copied: 'Копирано',
  done: 'Готово',
  save: 'Запази',
  oneMoment: 'Един момент…',
  cannotOpen: 'Страницата не можа да се отвори',
  preferences: {
    title: 'Език и цветове',
    where: 'Пази се само в този браузър.',
    language: 'Език',
    browser: 'Като браузъра: {{language}}',
    colours: 'Цветове',
    system: 'Като системата',
    dark: 'Тъмни',
    light: 'Светли',
    darkThemes: 'Когато е тъмно',
    lightThemes: 'Когато е светло',
  },
  notes: { red: 'Не е сигурно:', amber: 'Може да е по-строго:', how: 'Как да го оправите' },
  qrCode: 'QR код на текста по-долу',
  targets: {
    allowed: 'Разрешено',
    asks: 'Приложението иска това',
    refuse: 'Откажи',
    refuseOne: 'Откажи {{address}}',
    allow: 'Разреши',
    allowOne: 'Разреши {{address}}',
    askEach: 'Питай ме за всеки адрес',
    askEachFor: 'Питай отново за {{app}}',
    any: 'Разреши всеки адрес…',
    anyFor: 'Разреши всеки адрес за {{app}}',
    anyMeans:
      'Приложението ще може да се обръща към всеки адрес в интернет, без да Ви пита. Грешка в него може да изпрати каквото знае на всеки.',
    allowAll: 'Разреши всички',
  },
  errors: {
    unreachable: 'Сървърът не може да бъде достигнат. Опитайте отново след малко.',
    unexpected_answer: 'Сървърът не отговори както се очакваше. Опитайте отново след малко.',
    internal: 'Нещо се обърка. Презаредете страницата и опитайте отново.',
  },
} satisfies Messages<typeof en>;
