// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '../languages.ts';
import type en from './en.ts';

export default {
  tryAgain: 'Tentar de novo',
  cancel: 'Cancelar',
  keep: 'Manter',
  remove: 'Remover',
  removeAsk: 'Remover…',
  removeOne: 'Remover {{name}}',
  copy: 'Copiar',
  copied: 'Copiado',
  done: 'Pronto',
  save: 'Salvar',
  oneMoment: 'Um momento…',
  cannotOpen: 'Não foi possível abrir esta página',
  preferences: {
    title: 'Idioma e cores',
    where: 'Guardado apenas neste navegador.',
    language: 'Idioma',
    browser: 'Como o navegador: {{language}}',
    colours: 'Cores',
    system: 'Como o sistema',
    dark: 'Escuro',
    light: 'Claro',
    darkThemes: 'Quando está escuro',
    lightThemes: 'Quando está claro',
  },
  notes: { red: 'Não é seguro:', amber: 'Poderia ser mais rigoroso:', how: 'Como resolver' },
  qrCode: 'Código QR do texto abaixo',
  targets: {
    allowed: 'Permitido',
    asks: 'O aplicativo pede isto',
    refuse: 'Recusar',
    refuseOne: 'Recusar {{address}}',
    allow: 'Permitir',
    allowOne: 'Permitir {{address}}',
    askEach: 'Perguntar a cada endereço',
    askEachFor: 'Voltar a perguntar para {{app}}',
    any: 'Permitir qualquer endereço…',
    anyFor: 'Permitir qualquer endereço para {{app}}',
    anyMeans:
      'O aplicativo poderá chamar qualquer endereço da internet sem perguntar a você. Um erro nele poderia enviar o que ele sabe para qualquer pessoa.',
    allowAll: 'Permitir todos',
  },
  errors: {
    unreachable: 'Não foi possível acessar o servidor. Tente de novo em instantes.',
    unexpected_answer: 'O servidor não respondeu como esperado. Tente de novo em instantes.',
    internal: 'Algo deu errado. Recarregue a página e tente de novo.',
  },
} satisfies Messages<typeof en>;
