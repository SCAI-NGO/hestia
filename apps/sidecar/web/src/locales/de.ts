// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/de';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia zu Hause',
  password: {
    label: 'Passwort',
    again: 'Passwort noch einmal',
    mismatch: 'Die beiden Passwörter sind nicht gleich.',
    current: 'Bisheriges Passwort',
    'new': 'Neues Passwort',
    newAgain: 'Neues Passwort noch einmal',
    hint: 'Mindestens 12 Zeichen.',
  },
  enter: {
    notEncrypted:
      'Diese Seite kam ohne HTTPS. Andere Geräte in deinem Netzwerk können das Passwort mitlesen, das du eingibst.',
    setUpTitle: 'Richte deine Heimverbindung ein',
    setUpIntro:
      'Mit diesem Programm benutzen deine Apps von überall Dienste bei dir zu Hause. Wähl ein Passwort, damit nur du entscheidest, was sie benutzen dürfen.',
    code: 'Einrichtungscode',
    codeHint: 'Du findest ihn im Protokoll dieses Programms.',
    passwordHint:
      'Mindestens 12 Zeichen. Zurücksetzen lässt es sich nur, indem du alles neu einrichtest.',
    setUp: 'Einrichten',
    settingUp: 'Wird eingerichtet…',
    signIn: 'Anmelden',
    signingIn: 'Anmeldung läuft…',
    signOut: 'Abmelden',
    locked:
      'Das Programm wurde neu gestartet und braucht dein Passwort. Bis dahin erreichen deine Apps diesen Computer nicht.',
  },
  notSafe: 'Hier ist etwas nicht sicher.',
  overview: 'Übersicht',
  untitled: 'Deine Heimverbindung',
  connection: {
    title: 'Verbindung',
    none: 'Nicht verbunden',
    locked: 'Wartet auf das Passwort',
    offline: 'Hestia ist gerade nicht erreichbar. Es wird weiter versucht.',
    online: 'Verbunden',
    refused:
      'Hestia kennt diesen Computer nicht mehr. Beende die Verbindung hier und erstell dort einen neuen Code.',
    replaced:
      'Ein anderes Programm mit denselben Daten hat übernommen, deshalb hat dieses aufgehört. Wenn du keines gestartet hast, hat vielleicht jemand die Daten kopiert: Beende die Verbindung und verknüpfe deine Apps neu.',
    endAsk: 'Verbindung beenden…',
    endName: 'Die Verbindung mit Hestia beenden',
    endMeans:
      'Keine App erreicht diesen Computer mehr, und alle müssen neu verknüpft werden. Deine Dienste bleiben.',
    end: 'Beenden',
    connectTitle: 'Mit Hestia verbinden',
    connectIntro:
      'Öffne dein Konto in Hestia, füg dort eine Heimverbindung hinzu und füg den angezeigten Code hier ein.',
    code: 'Code von Hestia',
    connect: 'Verbinden',
    connecting: 'Verbindung wird aufgebaut…',
  },
  services: {
    title: 'Dienste',
    fixed: 'Sie kommen aus der Konfigurationsdatei. Ändere sie dort und starte das Programm neu.',
    intro: 'Was bei dir zu Hause läuft und deinen Apps angeboten werden darf.',
    add: 'Dienst hinzufügen',
    noKind: 'Keine Art angegeben',
    withKey: '{{kinds}}, mit einem Schlüssel in {{header}}',
    test: 'Testen',
    testing: 'Wird getestet…',
    testOne: '{{name}} testen',
    change: 'Ändern',
    changeOne: '{{name}} ändern',
    removeMeans:
      'Deine Apps können ihn nicht mehr benutzen. Der Dienst selbst wird nicht angerührt.',
    kind: 'Art',
    openai: 'OpenAI-kompatibel, etwa vLLM',
    openaiHint: 'Ohne das /v1 am Ende.',
    mcp: 'MCP-Server',
    mcpHint: 'Die ganze Adresse, wie ein MCP-Client sie bekäme.',
    other: 'Etwas anderes',
    class: 'Unter welcher Kennung Apps ihn finden',
    classHint: 'Danach suchen die Apps. Sieh nach, was deine App verlangt.',
    name: 'Name',
    address: 'Adresse',
    addressHint:
      'Ein Dienst auf diesem Computer ist unter host.docker.internal erreichbar, nicht unter localhost.',
    header: 'Header für den Schlüssel',
    key: 'Schlüssel',
    keyUnchanged: 'Unverändert',
    keyHint: 'Wird so gesendet, wie er hier steht. Deine Apps sehen ihn nie.',
    withoutKey: 'Ohne Schlüssel',
    needsKey: 'Der Dienst braucht einen Schlüssel',
  },
  tested: {
    answers: 'Er antwortet. Ob es der richtige Dienst ist, kann nur eine App sagen.',
    ollama: 'Ollama {{version}} antwortet.',
    openai_one: 'Er antwortet und bietet {{count}} Modell an.',
    openai_other: 'Er antwortet und bietet {{count}} Modelle an.',
    mcp: 'Der MCP-Server „{{name}}“ antwortet.',
    bad_address: 'Die Adresse lässt sich nicht benutzen.',
    key_refused: 'Er antwortet, lehnt aber den eingegebenen Schlüssel ab.',
    key_missing: 'Er antwortet, verlangt aber einen Schlüssel. Gib ihn beim Dienst ein.',
    no_answer: 'Es kam rechtzeitig keine Antwort.',
    not_ollama: 'Er antwortet, aber nicht so wie Ollama.',
    not_openai: 'Er antwortet, aber nicht wie ein OpenAI-kompatibler Dienst.',
    not_mcp: 'Er antwortet, aber nicht wie ein MCP-Server.',
    elsewhere: 'Er schickt Besucher weiter zu {{address}}. Gib stattdessen diese Adresse ein.',
    nothing: 'Unter {{host}} antwortet nichts. Läuft der Dienst?',
    nothing_container:
      'Unter {{host}} antwortet nichts. Dieses Programm läuft in einem Container, und dort ist diese Adresse der Container selbst. Gib für einen Dienst auf demselben Computer stattdessen host.docker.internal ein und lass den Dienst auch dort lauschen, nicht nur auf 127.0.0.1.',
    nothing_far:
      'Unter {{host}} antwortet nichts. Läuft der Dienst, und lauscht er auch für andere Computer?',
  },
  apps: {
    title: 'Apps',
    connectFirst: 'Verbinde dich zuerst mit Hestia.',
    none: 'Keine App erreicht diesen Computer.',
    link: 'App verknüpfen',
    mayUse: 'Darf {{names}} benutzen',
    mayUseNone: 'Darf keinen Dienst benutzen',
    notUsed: 'Nicht benutzt, seit dieses Programm läuft',
    inUse: 'Gerade in Benutzung, bisher {{amount}}',
    lastUsed: 'Zuletzt benutzt {{time}}, {{amount}}, seit dieses Programm läuft',
    changeOne: 'Ändern, was {{name}} benutzen darf',
    removeMeans:
      'Diese App erreicht deine Dienste auf keinem deiner Geräte mehr. Um sie wieder hereinzulassen, brauchst du einen neuen Code.',
    calls: 'Aufrufe ins Internet',
    callsWaiting: 'Aufrufe ins Internet: Die App bittet um eine Adresse',
    callsIntro:
      'Viele Dienste im Internet lehnen Aufrufe einer App im Browser ab. Dieser Computer macht sie stattdessen, zu den Adressen, die du erlaubst. Hestia kann sie nicht lesen.',
    name: 'Name der App',
    linkMeans:
      'Die App kann alles tun, was diese Dienste anbieten, auch ändern und löschen. Sie kann auch darum bitten, über diesen Computer Adressen im Internet aufzurufen. Verknüpfe nur Apps, denen du vertraust.',
    makeCode: 'Code erstellen',
    noServices: 'Es gibt noch keinen Dienst. Du kannst später wählen.',
    choose: 'Sie darf benutzen',
    codeTitle: 'Scanne das mit der App',
    codeMeans:
      'Oder füg es dort ein. Wer diesen Code hat, kann diese Dienste als diese App benutzen. Du siehst ihn nicht wieder.',
  },
  security: {
    title: 'Sicherheit',
    notes: 'Offene Hinweise',
    noNotes: 'Keine offenen Hinweise.',
    restart: 'Nach einem Neustart nach dem Passwort fragen',
    restartOn:
      'Ein. Die Schlüssel auf diesem Computer sind mit deinem Passwort verschlüsselt. Nach einem Neustart erreichen deine Apps ihn erst, wenn du dich hier anmeldest.',
    restartOff:
      'Aus. Nach einem Neustart ist das Programm von selbst wieder da. Dafür liegen seine Schlüssel lesbar auf der Festplatte.',
    restartOffMeans: 'Die Schlüssel liegen dann lesbar auf der Festplatte dieses Computers.',
    turnOff: 'Ausschalten',
    turnOffAsk: 'Ausschalten…',
    turnOn: 'Einschalten',
    turnOnAsk: 'Einschalten…',
    certificate: 'Zertifikat',
    certificateMeans:
      'Das Zertifikat, das dein Browser für diese Seiten zeigt, muss diesen SHA-256-Fingerabdruck haben. Ein anderer bedeutet, dass jemand dazwischensitzt.',
    password: 'Dein Passwort',
    changed: 'Dein Passwort ist geändert. Andere Browser wurden abgemeldet.',
    changePassword: 'Passwort ändern',
    change: 'Ändern',
  },
  notes: {
    plain_http: {
      what: 'Diese Seiten lassen sich aus deinem Netzwerk ohne HTTPS öffnen.',
      why: 'Andere Geräte im Netzwerk können mitlesen: dein Passwort und die Codes, die eine App hereinlassen. Damit kann jemand deine Dienste benutzen.',
      step1:
        'Nimm HESTIA_SIDECAR_PLAIN_HTTP aus den Einstellungen dieses Programms und starte es neu.',
      step2: 'Öffne diese Seiten ab jetzt mit https:// und Port 7443.',
      step3: 'Ändere hier dein Passwort, denn es könnte mitgelesen worden sein.',
      step4:
        'Lösche die Apps, die du in der Zwischenzeit verknüpft hast, und verknüpfe sie neu, aus demselben Grund.',
    },
    proxy_any: {
      what: '{{names}} dürfen über diesen Computer jede Adresse im Internet aufrufen.',
      why: 'Ein Fehler in der App, oder etwas, wozu sie überredet wurde, kann alles, was sie weiß, an irgendwen schicken. Mit einzelnen Adressen ginge das nicht.',
      step1: 'Drück in der Übersicht bei der App auf „Bei jeder Adresse fragen“.',
      step2: 'Die App bittet um das, was sie braucht. Erlaube diese Adressen dort.',
    },
    keys_readable: {
      what: 'Die Schlüssel deiner Apps und Dienste liegen lesbar auf der Festplatte dieses Computers.',
      why: 'Wer die Festplatte, eine Sicherung davon oder Administratorrechte hier bekommt, kann sich als dieser Computer oder als eine deiner Apps ausgeben. Dafür startet das Programm nach einem Neustart von selbst.',
      step1:
        'Schalte auf dieser Seite „Nach einem Neustart nach dem Passwort fragen“ ein. Die Schlüssel werden dann mit deinem Passwort verschlüsselt.',
      step2:
        'Öffne nach jedem Neustart diese Seiten und melde dich an. Vorher erreichen deine Apps diesen Computer nicht.',
      step3:
        'Lösche alte Sicherungen dieses Programms, denn in ihnen sind noch die lesbaren Schlüssel.',
    },
    plain_service: {
      what: 'Dieses Programm erreicht {{names}} über dein Netzwerk ohne HTTPS.',
      why: 'Zwischen diesem und dem anderen Computer können andere Geräte im Netzwerk lesen, was deine Apps senden und bekommen. Bis hierher ist es verschlüsselt.',
      step1:
        'Lass dieses Programm auf dem Computer laufen, auf dem der Dienst läuft, und gib den Dienst mit einer Adresse jenes Computers ein.',
      step2: 'Oder gib dem Dienst HTTPS und ändere seine Adresse hier auf https://.',
    },
  },
  errors: {
    use_https: 'Öffne das von einem anderen Computer mit https:// und Port 7443.',
    wrong_origin: 'Öffne diese Seiten selbst, um etwas zu ändern.',
    not_signed_in: 'Melde dich zuerst an.',
    not_found: 'Es ist nicht mehr da. Lade die Seite neu.',
    bad_request: 'Die Seite hat etwas Unerwartetes gesendet.',
    too_many: 'Zu viele Versuche. Warte eine Minute.',
    already_set_up: 'Es gibt schon ein Passwort. Melde dich damit an.',
    setup_code_wrong: 'Das ist nicht der aktuelle Einrichtungscode.',
    password_wrong: 'Das ist nicht das Passwort.',
    password_short: 'Nimm mindestens 12 Zeichen. Ein paar zufällige Wörter merkt man sich leicht.',
    fixed: 'Die Dienste kommen aus der Konfigurationsdatei. Ändere sie dort.',
    bad_name: 'Gib einen Namen mit höchstens 60 Zeichen ein.',
    name_taken: 'Diesen Namen gibt es schon.',
    bad_address:
      'Gib die ganze Adresse ein, etwa http://192.168.1.5:11434, ohne Benutzernamen und ohne Fragezeichen.',
    bad_class: 'Eine eigene Art beginnt mit x::, etwa x::weather.',
    bad_header:
      'Gib den Namen des Headers und den Schlüssel in einfachen Buchstaben, Ziffern und Zeichen ein. Nach einer neuen Adresse muss der Schlüssel noch einmal eingegeben werden.',
    no_home: 'Verbinde dieses Programm zuerst mit Hestia.',
    has_home:
      'Dieses Programm ist schon verbunden. Beende zuerst diese Verbindung, um eine andere zu benutzen.',
    code_malformed:
      'Das ist kein Code für eine Heimverbindung. Füg in deinem Konto in Hestia eine hinzu und kopier den ganzen Code.',
    code_plain_http:
      'Der Code nennt eine Adresse ohne https. Nur dieser Computer darf darauf verzichten.',
    code_unreachable: 'Der im Code genannte Server ist von hier nicht erreichbar.',
    code_gone: 'Dieser Code wurde schon benutzt oder ist zu alt. Erstell in Hestia einen neuen.',
    code_elsewhere:
      'Der im Code genannte Server hat geantwortet, aber nicht wie ein Hestia mit Heimverbindungen.',
  },
} satisfies Messages<typeof en>;
