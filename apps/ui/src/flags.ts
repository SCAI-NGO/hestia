// SPDX-License-Identifier: AGPL-3.0-only

import bg from 'flag-icons/flags/4x3/bg.svg?url';
// Served from here: as emoji they are two letters on Windows, and from elsewhere they would tell who opens the page.
import br from 'flag-icons/flags/4x3/br.svg?url';
import de from 'flag-icons/flags/4x3/de.svg?url';
import es from 'flag-icons/flags/4x3/es.svg?url';
import fr from 'flag-icons/flags/4x3/fr.svg?url';
import gb from 'flag-icons/flags/4x3/gb.svg?url';
import it from 'flag-icons/flags/4x3/it.svg?url';
import jp from 'flag-icons/flags/4x3/jp.svg?url';
import ke from 'flag-icons/flags/4x3/ke.svg?url';
import kr from 'flag-icons/flags/4x3/kr.svg?url';
import tw from 'flag-icons/flags/4x3/tw.svg?url';
import ua from 'flag-icons/flags/4x3/ua.svg?url';
import type { Language } from './languages.ts';

/** That of each locale's country. */
export const flags: Record<Language, string> = {
  en: gb,
  de,
  fr,
  es,
  it,
  uk: ua,
  bg,
  ja: jp,
  'pt-BR': br,
  ko: kr,
  'zh-TW': tw,
  sw: ke,
};
