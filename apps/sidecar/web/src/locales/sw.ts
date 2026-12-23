// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/sw';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia nyumbani',
  password: {
    label: 'Nenosiri',
    again: 'Nenosiri tena',
    mismatch: 'Manenosiri mawili hayalingani.',
    current: 'Nenosiri la sasa',
    'new': 'Nenosiri jipya',
    newAgain: 'Nenosiri jipya tena',
    hint: 'Angalau herufi 12.',
  },
  enter: {
    notEncrypted:
      'Ukurasa huu ulifika bila HTTPS. Vifaa vingine kwenye mtandao wako vinaweza kusoma nenosiri unaloandika.',
    setUpTitle: 'Sanidi kiungo chako cha nyumbani',
    setUpIntro:
      'Kwa programu hii, programu zako hutumia huduma zilizo nyumbani kwako kutoka popote. Chagua nenosiri, ili wewe pekee uamue zinachoweza kutumia.',
    code: 'Msimbo wa usanidi',
    codeHint: 'Unaupata kwenye kumbukumbu za programu hii.',
    passwordHint: 'Angalau herufi 12. Haliwezi kuwekwa upya bila kusanidi kila kitu tena.',
    setUp: 'Sanidi',
    settingUp: 'Inasanidi…',
    signIn: 'Ingia',
    signingIn: 'Inaingia…',
    signOut: 'Toka',
    locked:
      'Programu imeanzishwa upya na inahitaji nenosiri lako. Hadi hapo programu zako haziwezi kufikia kompyuta hii.',
  },
  notSafe: 'Kuna kisicho salama hapa.',
  overview: 'Muhtasari',
  untitled: 'Kiungo chako cha nyumbani',
  connection: {
    title: 'Muunganisho',
    none: 'Haijaunganishwa',
    locked: 'Inasubiri nenosiri',
    offline: 'Hestia haipatikani kwa sasa. Inaendelea kujaribu.',
    online: 'Imeunganishwa',
    refused:
      'Hestia haiijui tena kompyuta hii. Maliza muunganisho hapa na utengeneze msimbo mpya huko.',
    replaced:
      'Programu nyingine yenye data ileile imechukua nafasi, hivyo hii imesimama. Kama hukuianzisha, huenda mtu amenakili data: maliza muunganisho na uunganishe programu zako tena.',
    endAsk: 'Maliza muunganisho…',
    endName: 'Maliza muunganisho na Hestia',
    endMeans:
      'Hakuna programu itakayoweza tena kufikia kompyuta hii, na zote zitahitaji kuunganishwa tena. Huduma zako zinabaki.',
    end: 'Maliza',
    connectTitle: 'Unganisha na Hestia',
    connectIntro:
      'Fungua akaunti yako kwenye Hestia, ongeza kiungo cha nyumbani huko, na ubandike hapa msimbo unaoonyeshwa.',
    code: 'Msimbo kutoka Hestia',
    connect: 'Unganisha',
    connecting: 'Inaunganisha…',
  },
  services: {
    title: 'Huduma',
    fixed: 'Zinatoka kwenye faili ya usanidi. Zibadilishe huko na uanzishe programu upya.',
    intro: 'Kinachofanya kazi nyumbani kwako na kinachoweza kutolewa kwa programu zako.',
    add: 'Ongeza huduma',
    noKind: 'Hakuna aina iliyotajwa',
    withKey: '{{kinds}}, na ufunguo katika {{header}}',
    test: 'Jaribu',
    testing: 'Inajaribu…',
    testOne: 'Jaribu {{name}}',
    change: 'Badilisha',
    changeOne: 'Badilisha {{name}}',
    removeMeans: 'Programu zako hazitaweza tena kuitumia. Huduma yenyewe haiguswi.',
    kind: 'Aina',
    openai: 'Inayooana na OpenAI, kama vLLM',
    openaiHint: 'Bila /v1 mwishoni.',
    mcp: 'Seva ya MCP',
    mcpHint: 'Anwani kamili, kama ambavyo mteja wa MCP angeipata.',
    other: 'Kitu kingine',
    class: 'Programu zinaitambua kama',
    classHint: 'Programu huitafuta kwa hii. Angalia yako inaomba nini.',
    name: 'Jina',
    address: 'Anwani',
    addressHint: 'Huduma iliyo kwenye kompyuta hii iko kwenye host.docker.internal, si localhost.',
    header: 'Kichwa cha ufunguo',
    key: 'Ufunguo',
    keyUnchanged: 'Haujabadilika',
    keyHint: 'Hutumwa kama ulivyo hapa. Programu zako haziuoni kamwe.',
    withoutKey: 'Bila ufunguo',
    needsKey: 'Huduma inahitaji ufunguo',
  },
  tested: {
    answers: 'Inajibu. Ni programu tu inayoweza kusema kama ni huduma sahihi.',
    ollama: 'Ollama {{version}} inajibu.',
    openai_one: 'Inajibu na inatoa modeli {{count}}.',
    openai_other: 'Inajibu na inatoa modeli {{count}}.',
    mcp: 'Seva ya MCP “{{name}}” inajibu.',
    bad_address: 'Anwani hii haiwezi kutumika.',
    key_refused: 'Inajibu, lakini inakataa ufunguo ulioweka.',
    key_missing: 'Inajibu, lakini inaomba ufunguo. Uweke kwenye huduma.',
    no_answer: 'Hakukuwa na jibu kwa wakati.',
    not_ollama: 'Inajibu, lakini si kama Ollama.',
    not_openai: 'Inajibu, lakini si kama huduma inayooana na OpenAI.',
    not_mcp: 'Inajibu, lakini si kama seva ya MCP.',
    elsewhere: 'Inawaelekeza wageni wake kwenye {{address}}. Weka anwani hiyo badala yake.',
    nothing: 'Hakuna kinachojibu kwenye {{host}}. Je, huduma inafanya kazi?',
    nothing_container:
      'Hakuna kinachojibu kwenye {{host}}. Programu hii inafanya kazi ndani ya kontena, ambako anwani hii ni kontena lenyewe. Kwa huduma iliyo kwenye kompyuta hii hii, weka host.docker.internal badala yake, na uifanye huduma isikilize huko pia, si kwenye 127.0.0.1 tu.',
    nothing_far:
      'Hakuna kinachojibu kwenye {{host}}. Je, huduma inafanya kazi, na inasikiliza kompyuta nyingine?',
  },
  apps: {
    title: 'Programu',
    connectFirst: 'Unganisha na Hestia kwanza.',
    none: 'Hakuna programu inayoweza kufikia kompyuta hii.',
    link: 'Unganisha programu',
    mayUse: 'Inaweza kutumia {{names}}',
    mayUseNone: 'Haiwezi kutumia huduma yoyote',
    notUsed: 'Haijatumika tangu programu hii ianze',
    inUse: 'Inatumika sasa, {{amount}} hadi sasa',
    lastUsed: 'Ilitumika mwisho {{time}}, {{amount}} tangu programu hii ianze',
    changeOne: 'Badilisha kile {{name}} inaweza kutumia',
    removeMeans:
      'Programu hii haitaweza tena kufikia huduma zako, kwenye kifaa chako chochote. Ili kuiruhusu tena, unahitaji msimbo mpya.',
    calls: 'Maombi kwa intaneti',
    callsWaiting: 'Maombi kwa intaneti: programu inaomba anwani',
    callsIntro:
      'Huduma nyingi kwenye intaneti hukataa maombi kutoka kwa programu iliyo kwenye kivinjari. Kompyuta hii huyatuma badala yake, kwa anwani unazoruhusu. Hestia haiwezi kuyasoma.',
    name: 'Jina la programu',
    linkMeans:
      'Programu inaweza kufanya yote ambayo huduma hizi zinatoa, pamoja na kubadilisha na kufuta. Inaweza pia kuomba kuwasiliana na anwani za intaneti kupitia kompyuta hii. Unganisha tu programu unazoziamini.',
    makeCode: 'Tengeneza msimbo',
    noServices: 'Bado hakuna huduma. Unaweza kuchagua baadaye.',
    choose: 'Inaweza kutumia',
    codeTitle: 'Changanua hii kwa programu',
    codeMeans:
      'Au ubandike huko. Aliye na msimbo huu anaweza kutumia huduma hizi kama programu hii. Hutauona tena.',
  },
  security: {
    title: 'Usalama',
    notes: 'Ilani zilizo wazi',
    noNotes: 'Hakuna ilani zilizo wazi.',
    restart: 'Uliza nenosiri baada ya kuanzisha upya',
    restartOn:
      'Imewashwa. Funguo kwenye kompyuta hii zimesimbwa kwa nenosiri lako. Baada ya kuanzisha upya, programu zako haziwezi kuifikia hadi uingie hapa.',
    restartOff:
      'Imezimwa. Baada ya kuanzisha upya, programu hurudi yenyewe. Kwa hilo, funguo zake zinasomeka kwenye diski.',
    restartOffMeans: 'Funguo zitasomeka kwenye diski ya kompyuta hii.',
    turnOff: 'Zima',
    turnOffAsk: 'Zima…',
    turnOn: 'Washa',
    turnOnAsk: 'Washa…',
    certificate: 'Cheti',
    certificateMeans:
      'Cheti ambacho kivinjari chako kinaonyesha kwa kurasa hizi lazima kiwe na alama hii ya SHA-256. Tofauti inamaanisha kuna mtu katikati.',
    password: 'Nenosiri lako',
    changed: 'Nenosiri lako limebadilishwa. Vivinjari vingine vimeondolewa.',
    changePassword: 'Badilisha nenosiri',
    change: 'Badilisha',
  },
  notes: {
    plain_http: {
      what: 'Kurasa hizi zinaweza kufunguliwa kutoka mtandao wako bila HTTPS.',
      why: 'Vifaa vingine kwenye mtandao vinaweza kusoma nenosiri lako na misimbo inayoruhusu programu kuingia. Kwa hivyo mtu anaweza kutumia huduma zako.',
      step1: 'Ondoa HESTIA_SIDECAR_PLAIN_HTTP kwenye mipangilio ya programu hii na uianzishe upya.',
      step2: 'Kuanzia sasa fungua kurasa hizi kwa https:// na mlango 7443.',
      step3: 'Badilisha nenosiri lako hapa, kwa sababu huenda limesomwa.',
      step4: 'Futa programu ulizounganisha wakati huo na uziunganishe tena, kwa sababu hiyo hiyo.',
    },
    proxy_any: {
      what: '{{names}} zinaweza kuwasiliana na anwani yoyote kwenye intaneti kupitia kompyuta hii.',
      why: 'Kosa katika programu, au jambo iliyoshawishiwa kufanya, linaweza kutuma inachojua kwa mtu yeyote. Kwa anwani moja moja isingeweza.',
      step1: 'Kwenye muhtasari, bonyeza “Niulize kwa kila anwani” kwa programu.',
      step2: 'Programu inaomba inachohitaji. Ruhusu anwani hizo huko.',
    },
    keys_readable: {
      what: 'Funguo za programu na huduma zako zinasomeka kwenye diski ya kompyuta hii.',
      why: 'Anayepata diski, nakala yake rudufu au haki za msimamizi hapa anaweza kujifanya kompyuta hii au moja ya programu zako. Kwa kubadilishana, programu inaweza kurudi yenyewe baada ya kuanzishwa upya.',
      step1:
        'Washa “Uliza nenosiri baada ya kuanzisha upya” kwenye ukurasa huu. Funguo zitasimbwa kwa nenosiri lako.',
      step2:
        'Baada ya kila kuanzisha upya, fungua kurasa hizi na uingie. Kabla ya hapo programu zako haziwezi kufikia kompyuta hii.',
      step3:
        'Futa nakala rudufu za zamani za programu hii, kwa sababu funguo zinazosomeka bado zimo.',
    },
    plain_service: {
      what: 'Programu hii hufikia {{names}} kupitia mtandao wako bila HTTPS.',
      why: 'Kati ya kompyuta hii na ile nyingine, vifaa vingine kwenye mtandao vinaweza kusoma kile ambacho programu zako hutuma na kupokea. Hadi hapa imesimbwa.',
      step1:
        'Endesha programu hii kwenye kompyuta ambako huduma ipo, na uweke huduma kwa anwani ya kompyuta hiyo.',
      step2: 'Au ipe huduma HTTPS, na ubadilishe anwani yake hapa kuwa https://.',
    },
  },
  errors: {
    use_https: 'Kutoka kompyuta nyingine, fungua kwa https:// na mlango 7443.',
    wrong_origin: 'Fungua kurasa hizi mwenyewe ili kubadilisha kitu.',
    not_signed_in: 'Ingia kwanza.',
    not_found: 'Hiki hakipo tena. Pakia ukurasa upya.',
    bad_request: 'Ukurasa umetuma kitu kisichotarajiwa.',
    too_many: 'Majaribio mengi mno. Subiri dakika moja.',
    already_set_up: 'Tayari kuna nenosiri. Ingia nalo.',
    setup_code_wrong: 'Huu si msimbo wa usanidi wa sasa.',
    password_wrong: 'Hili si nenosiri.',
    password_short: 'Tumia angalau herufi 12. Maneno machache ya kubahatisha ni rahisi kukumbuka.',
    fixed: 'Huduma zinatoka kwenye faili ya usanidi. Zibadilishe huko.',
    bad_name: 'Ipe jina lisilozidi herufi 60.',
    name_taken: 'Tayari kuna moja yenye jina hili.',
    bad_address:
      'Weka anwani kamili, kama http://192.168.1.5:11434, bila jina la mtumiaji na bila alama ya kuuliza.',
    bad_class: 'Aina yako mwenyewe huanza na x::, kama x::weather.',
    bad_header:
      'Weka jina la kichwa na ufunguo kwa herufi, tarakimu na alama rahisi. Baada ya anwani mpya, ufunguo unahitaji kuwekwa tena.',
    no_home: 'Unganisha programu hii na Hestia kwanza.',
    has_home:
      'Programu hii tayari imeunganishwa. Maliza muunganisho huo kwanza ili kutumia mwingine.',
    code_malformed:
      'Huu si msimbo wa kiungo cha nyumbani. Ongeza kimoja kwenye akaunti yako ya Hestia na unakili msimbo wote.',
    code_plain_http:
      'Msimbo unataja anwani bila https. Ni kompyuta hii pekee inayoweza kufanya bila hiyo.',
    code_unreachable: 'Seva iliyotajwa kwenye msimbo haipatikani kutoka hapa.',
    code_gone: 'Msimbo huu umeshatumika au ni wa zamani mno. Tengeneza mpya kwenye Hestia.',
    code_elsewhere:
      'Seva iliyotajwa kwenye msimbo ilijibu, lakini si kama Hestia yenye viungo vya nyumbani.',
  },
} satisfies Messages<typeof en>;
