// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/it';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia a casa',
  password: {
    label: 'Password',
    again: 'Password di nuovo',
    mismatch: 'Le due password non sono uguali.',
    current: 'Password attuale',
    'new': 'Nuova password',
    newAgain: 'Nuova password di nuovo',
    hint: 'Almeno 12 caratteri.',
  },
  enter: {
    notEncrypted:
      'Questa pagina è arrivata senza HTTPS. Altri dispositivi nella tua rete possono leggere la password che inserisci.',
    setUpTitle: 'Configura il tuo collegamento a casa',
    setUpIntro:
      'Con questo programma le tue app usano da ovunque i servizi di casa tua. Scegli una password, così solo tu decidi che cosa possono usare.',
    code: 'Codice di configurazione',
    codeHint: 'Lo trovi nel registro di questo programma.',
    passwordHint: 'Almeno 12 caratteri. Non si può reimpostare senza configurare tutto da capo.',
    setUp: 'Configura',
    settingUp: 'Configurazione in corso…',
    signIn: 'Accedi',
    signingIn: 'Accesso in corso…',
    signOut: 'Esci',
    locked:
      'Il programma si è riavviato e ha bisogno della tua password. Fino ad allora le tue app non possono raggiungere questo computer.',
  },
  notSafe: 'Qualcosa qui non è sicuro.',
  overview: 'Panoramica',
  untitled: 'Il tuo collegamento a casa',
  connection: {
    title: 'Connessione',
    none: 'Non connesso',
    locked: 'In attesa della password',
    offline: 'Al momento Hestia non è raggiungibile. Nuovo tentativo in corso.',
    online: 'Connesso',
    refused:
      'Hestia non conosce più questo computer. Termina la connessione qui e crea lì un nuovo codice.',
    replaced:
      'Un altro programma con gli stessi dati ha preso il posto di questo, che quindi si è fermato. Se non ne hai avviato uno, forse qualcuno ha copiato i dati: termina la connessione e collega di nuovo le tue app.',
    endAsk: 'Termina la connessione…',
    endName: 'Termina la connessione con Hestia',
    endMeans:
      'Nessuna app potrà più raggiungere questo computer, e tutte andranno collegate di nuovo. I tuoi servizi restano.',
    end: 'Termina',
    connectTitle: 'Connetti a Hestia',
    connectIntro:
      'Apri il tuo account in Hestia, aggiungi lì un collegamento a casa e incolla qui il codice che ti mostra.',
    code: 'Codice di Hestia',
    connect: 'Connetti',
    connecting: 'Connessione in corso…',
  },
  services: {
    title: 'Servizi',
    fixed: 'Vengono dal file di configurazione. Modificali lì e riavvia il programma.',
    intro: 'Ciò che funziona a casa tua e può essere offerto alle tue app.',
    add: 'Aggiungi un servizio',
    noKind: 'Nessun tipo indicato',
    withKey: '{{kinds}}, con una chiave in {{header}}',
    test: 'Prova',
    testing: 'Prova in corso…',
    testOne: 'Prova {{name}}',
    change: 'Modifica',
    changeOne: 'Modifica {{name}}',
    removeMeans: 'Le tue app non potranno più usarlo. Il servizio stesso non viene toccato.',
    kind: 'Tipo',
    openai: 'Compatibile con OpenAI, come vLLM',
    openaiHint: 'Senza il /v1 alla fine.',
    mcp: 'Server MCP',
    mcpHint: 'L’indirizzo completo, come lo riceverebbe un client MCP.',
    other: 'Altro',
    class: 'Come lo conoscono le app',
    classHint: 'Le app lo cercano così. Guarda che cosa chiede la tua.',
    name: 'Nome',
    address: 'Indirizzo',
    addressHint: 'Un servizio su questo computer si trova a host.docker.internal, non a localhost.',
    header: 'Intestazione per la chiave',
    key: 'Chiave',
    keyUnchanged: 'Invariata',
    keyHint: 'Inviata così com’è qui. Le tue app non la vedono mai.',
    withoutKey: 'Senza chiave',
    needsKey: 'Il servizio ha bisogno di una chiave',
  },
  tested: {
    answers: 'Risponde. Solo un’app può dire se è il servizio giusto.',
    ollama: 'Ollama {{version}} risponde.',
    openai_one: 'Risponde e offre {{count}} modello.',
    openai_many: 'Risponde e offre {{count}} modelli.',
    openai_other: 'Risponde e offre {{count}} modelli.',
    mcp: 'Il server MCP «{{name}}» risponde.',
    bad_address: 'L’indirizzo non può essere usato.',
    key_refused: 'Risponde, ma rifiuta la chiave che hai inserito.',
    key_missing: 'Risponde, ma chiede una chiave. Inseriscila nel servizio.',
    no_answer: 'Nessuna risposta in tempo.',
    not_ollama: 'Risponde, ma non come fa Ollama.',
    not_openai: 'Risponde, ma non come un servizio compatibile con OpenAI.',
    not_mcp: 'Risponde, ma non come un server MCP.',
    elsewhere: 'Manda i visitatori a {{address}}. Inserisci invece quell’indirizzo.',
    nothing: 'Nulla risponde a {{host}}. Il servizio è in funzione?',
    nothing_container:
      'Nulla risponde a {{host}}. Questo programma gira in un container, dove questo indirizzo è il container stesso. Per un servizio sullo stesso computer inserisci invece host.docker.internal e fai in modo che il servizio ascolti anche lì, non solo su 127.0.0.1.',
    nothing_far:
      'Nulla risponde a {{host}}. Il servizio è in funzione, e ascolta anche altri computer?',
  },
  apps: {
    title: 'App',
    connectFirst: 'Prima connetti a Hestia.',
    none: 'Nessuna app può raggiungere questo computer.',
    link: 'Collega un’app',
    mayUse: 'Può usare {{names}}',
    mayUseNone: 'Non può usare alcun servizio',
    notUsed: 'Non usata da quando è partito questo programma',
    inUse: 'In uso ora, {{amount}} finora',
    lastUsed: 'Ultimo uso {{time}}, {{amount}} da quando è partito questo programma',
    changeOne: 'Modifica ciò che {{name}} può usare',
    removeMeans:
      'Questa app non potrà più raggiungere i tuoi servizi, da nessuno dei tuoi dispositivi. Per farla rientrare ti serve un nuovo codice.',
    calls: 'Chiamate a Internet',
    callsWaiting: 'Chiamate a Internet: l’app chiede un indirizzo',
    callsIntro:
      'Molti servizi su Internet rifiutano le chiamate di un’app nel browser. Questo computer le fa al suo posto, verso gli indirizzi che consenti. Hestia non può leggerle.',
    name: 'Nome dell’app',
    linkMeans:
      'L’app può fare tutto ciò che questi servizi offrono, anche modificare ed eliminare. Può anche chiedere di chiamare indirizzi su Internet attraverso questo computer. Collega solo app di cui ti fidi.',
    makeCode: 'Crea un codice',
    noServices: 'Non c’è ancora alcun servizio. Puoi scegliere più tardi.',
    choose: 'Può usare',
    codeTitle: 'Scansiona questo con l’app',
    codeMeans:
      'Oppure incollalo lì. Chi ha questo codice può usare questi servizi come se fosse questa app. Non lo vedrai più.',
  },
  security: {
    title: 'Sicurezza',
    notes: 'Avvisi aperti',
    noNotes: 'Nessun avviso aperto.',
    restart: 'Chiedi la password dopo un riavvio',
    restartOn:
      'Attivo. Le chiavi su questo computer sono cifrate con la tua password. Dopo un riavvio le tue app non possono raggiungerlo finché non accedi qui.',
    restartOff:
      'Disattivato. Dopo un riavvio il programma torna da solo. Per questo le sue chiavi sono leggibili sul disco.',
    restartOffMeans: 'Le chiavi saranno leggibili sul disco di questo computer.',
    turnOff: 'Disattiva',
    turnOffAsk: 'Disattiva…',
    turnOn: 'Attiva',
    turnOnAsk: 'Attiva…',
    certificate: 'Certificato',
    certificateMeans:
      'Il certificato che il tuo browser mostra per queste pagine deve avere questa impronta SHA-256. Un’altra significa che qualcuno si è messo in mezzo.',
    password: 'La tua password',
    changed: 'La tua password è stata cambiata. Gli altri browser sono stati disconnessi.',
    changePassword: 'Cambia la password',
    change: 'Modifica',
  },
  notes: {
    plain_http: {
      what: 'Queste pagine si possono aprire dalla tua rete senza HTTPS.',
      why: 'Altri dispositivi nella rete possono leggere: la tua password e i codici che fanno entrare un’app. Con quelli qualcuno può usare i tuoi servizi.',
      step1: 'Togli HESTIA_SIDECAR_PLAIN_HTTP dalle impostazioni di questo programma e riavvialo.',
      step2: 'D’ora in poi apri queste pagine con https:// e la porta 7443.',
      step3: 'Cambia qui la tua password, perché potrebbe essere stata letta.',
      step4:
        'Elimina le app che hai collegato nel frattempo e collegale di nuovo, per lo stesso motivo.',
    },
    proxy_any: {
      what: '{{names}} possono chiamare qualsiasi indirizzo su Internet attraverso questo computer.',
      why: 'Un errore nell’app, o qualcosa a cui è stata convinta, può inviare ciò che sa a chiunque. Con singoli indirizzi non potrebbe.',
      step1: 'Nella panoramica, premi «Chiedimi per ogni indirizzo» accanto all’app.',
      step2: 'L’app chiede ciò che le serve. Consenti lì quegli indirizzi.',
    },
    keys_readable: {
      what: 'Le chiavi delle tue app e dei tuoi servizi sono leggibili sul disco di questo computer.',
      why: 'Chi ottiene il disco, un suo backup o i diritti di amministratore qui può fingersi questo computer o una delle tue app. In cambio il programma può ripartire da solo dopo un riavvio.',
      step1:
        'Attiva «Chiedi la password dopo un riavvio» in questa pagina. Le chiavi vengono allora cifrate con la tua password.',
      step2:
        'Dopo ogni riavvio apri queste pagine e accedi. Prima di allora le tue app non possono raggiungere questo computer.',
      step3:
        'Elimina i vecchi backup di questo programma, perché contengono ancora le chiavi leggibili.',
    },
    plain_service: {
      what: 'Questo programma raggiunge {{names}} attraverso la tua rete senza HTTPS.',
      why: 'Tra questo computer e l’altro, altri dispositivi nella rete possono leggere ciò che le tue app inviano e ricevono. Fin qui è cifrato.',
      step1:
        'Esegui questo programma sul computer dove gira il servizio, e inserisci il servizio con un indirizzo di quel computer.',
      step2: 'Oppure dai HTTPS al servizio e cambia qui il suo indirizzo in https://.',
    },
  },
  errors: {
    use_https: 'Da un altro computer, apri con https:// e la porta 7443.',
    wrong_origin: 'Apri tu queste pagine per modificare qualcosa.',
    not_signed_in: 'Prima accedi.',
    not_found: 'Non c’è più. Ricarica la pagina.',
    bad_request: 'La pagina ha inviato qualcosa di imprevisto.',
    too_many: 'Troppi tentativi. Aspetta un minuto.',
    already_set_up: 'C’è già una password. Accedi con quella.',
    setup_code_wrong: 'Questo non è il codice di configurazione attuale.',
    password_wrong: 'Questa non è la password.',
    password_short: 'Usa almeno 12 caratteri. Alcune parole a caso sono facili da ricordare.',
    fixed: 'I servizi vengono dal file di configurazione. Modificali lì.',
    bad_name: 'Dagli un nome di al massimo 60 caratteri.',
    name_taken: 'Ce n’è già uno con questo nome.',
    bad_address:
      'Inserisci l’indirizzo completo, come http://192.168.1.5:11434, senza nome utente né punto interrogativo.',
    bad_class: 'Un tipo tuo inizia con x::, come x::weather.',
    bad_header:
      'Inserisci il nome dell’intestazione e la chiave con lettere, cifre e segni semplici. Dopo un nuovo indirizzo la chiave va inserita di nuovo.',
    no_home: 'Prima connetti questo programma a Hestia.',
    has_home:
      'Questo programma è già connesso. Prima termina quella connessione per usarne un’altra.',
    code_malformed:
      'Questo non è un codice per un collegamento a casa. Aggiungine uno nel tuo account in Hestia e copia l’intero codice.',
    code_plain_http:
      'Il codice indica un indirizzo senza https. Solo questo computer può farne a meno.',
    code_unreachable: 'Il server indicato nel codice non è raggiungibile da qui.',
    code_gone: 'Questo codice è già stato usato o è troppo vecchio. Creane uno nuovo in Hestia.',
    code_elsewhere:
      'Il server indicato nel codice ha risposto, ma non come un Hestia con collegamenti a casa.',
  },
} satisfies Messages<typeof en>;
