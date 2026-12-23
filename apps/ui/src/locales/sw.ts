// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Jaribu tena',
  cancel: 'Ghairi',
  keep: 'Acha ibaki',
  remove: 'Ondoa',
  removeAsk: 'Ondoa…',
  removeOne: 'Ondoa {{name}}',
  copy: 'Nakili',
  copied: 'Imenakiliwa',
  done: 'Tayari',
  save: 'Hifadhi',
  oneMoment: 'Subiri kidogo…',
  cannotOpen: 'Ukurasa huu haukuweza kufunguliwa',
  preferences: {
    title: 'Lugha na rangi',
    where: 'Huhifadhiwa katika kivinjari hiki tu.',
    language: 'Lugha',
    browser: 'Kama kivinjari: {{language}}',
    colours: 'Rangi',
    system: 'Kama mfumo',
    dark: 'Giza',
    light: 'Mwangaza',
    darkThemes: 'Wakati wa giza',
    lightThemes: 'Wakati wa mwanga',
  },
  notes: { red: 'Si salama:', amber: 'Inaweza kuwa kali zaidi:', how: 'Jinsi ya kurekebisha' },
  qrCode: 'Msimbo wa QR wa maandishi yaliyo hapa chini',
  targets: {
    allowed: 'Imeruhusiwa',
    asks: 'Programu inaomba hii',
    refuse: 'Kataa',
    refuseOne: 'Kataa {{address}}',
    allow: 'Ruhusu',
    allowOne: 'Ruhusu {{address}}',
    askEach: 'Niulize kwa kila anwani',
    askEachFor: 'Uliza tena kwa {{app}}',
    any: 'Ruhusu anwani yoyote…',
    anyFor: 'Ruhusu anwani yoyote kwa {{app}}',
    anyMeans:
      'Programu itaweza kuwasiliana na kila anwani kwenye intaneti bila kukuuliza. Kosa ndani yake linaweza kutuma inachojua kwa mtu yeyote.',
    allowAll: 'Ruhusu zote',
  },
  errors: {
    unreachable: 'Seva haipatikani. Jaribu tena baada ya muda mfupi.',
    unexpected_answer: 'Seva haikujibu kama ilivyotarajiwa. Jaribu tena baada ya muda mfupi.',
    internal: 'Hitilafu imetokea. Pakia ukurasa upya na ujaribu tena.',
  },
} satisfies Messages<typeof en>;
