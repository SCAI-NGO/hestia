// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/fr';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia à la maison',
  password: {
    label: 'Mot de passe',
    again: 'Mot de passe, encore une fois',
    mismatch: 'Les deux mots de passe ne sont pas identiques.',
    current: 'Mot de passe actuel',
    'new': 'Nouveau mot de passe',
    newAgain: 'Nouveau mot de passe, encore une fois',
    hint: 'Au moins 12 caractères.',
  },
  enter: {
    notEncrypted:
      'Cette page est arrivée sans HTTPS. D’autres appareils de votre réseau peuvent lire le mot de passe que vous saisissez.',
    setUpTitle: 'Configurez votre liaison domestique',
    setUpIntro:
      'Ce programme permet à vos applications d’utiliser de partout des services chez vous. Choisissez un mot de passe, pour que vous seul décidiez de ce qu’elles peuvent utiliser.',
    code: 'Code d’installation',
    codeHint: 'Vous le trouvez dans le journal de ce programme.',
    passwordHint:
      'Au moins 12 caractères. Il ne peut pas être réinitialisé sans tout configurer à nouveau.',
    setUp: 'Configurer',
    settingUp: 'Configuration…',
    signIn: 'Se connecter',
    signingIn: 'Connexion…',
    signOut: 'Se déconnecter',
    locked:
      'Le programme a redémarré et a besoin de votre mot de passe. D’ici là, vos applications ne peuvent pas joindre cet ordinateur.',
  },
  notSafe: 'Quelque chose ici n’est pas sûr.',
  overview: 'Vue d’ensemble',
  untitled: 'Votre liaison domestique',
  connection: {
    title: 'Connexion',
    none: 'Non connecté',
    locked: 'En attente du mot de passe',
    offline: 'Hestia est injoignable pour le moment. Nouvel essai en cours.',
    online: 'Connecté',
    refused:
      'Hestia ne connaît plus cet ordinateur. Mettez fin à la connexion ici et créez-y un nouveau code.',
    replaced:
      'Un autre programme avec les mêmes données a pris le relais, celui-ci s’est donc arrêté. Si vous n’en avez pas lancé, quelqu’un a peut-être copié les données : mettez fin à la connexion et liez à nouveau vos applications.',
    endAsk: 'Mettre fin à la connexion…',
    endName: 'Mettre fin à la connexion avec Hestia',
    endMeans:
      'Plus aucune application ne peut joindre cet ordinateur, et toutes devront être liées à nouveau. Vos services restent.',
    end: 'Y mettre fin',
    connectTitle: 'Se connecter à Hestia',
    connectIntro:
      'Ouvrez votre compte dans Hestia, ajoutez-y une liaison domestique et collez ici le code affiché.',
    code: 'Code de Hestia',
    connect: 'Connecter',
    connecting: 'Connexion en cours…',
  },
  services: {
    title: 'Services',
    fixed: 'Ils viennent du fichier de configuration. Modifiez-les là et redémarrez le programme.',
    intro: 'Ce qui fonctionne chez vous et peut être proposé à vos applications.',
    add: 'Ajouter un service',
    noKind: 'Aucun type indiqué',
    withKey: '{{kinds}}, avec une clé dans {{header}}',
    test: 'Tester',
    testing: 'Test en cours…',
    testOne: 'Tester {{name}}',
    change: 'Modifier',
    changeOne: 'Modifier {{name}}',
    removeMeans:
      'Vos applications ne pourront plus l’utiliser. Le service lui-même n’est pas touché.',
    kind: 'Type',
    openai: 'Compatible OpenAI, comme vLLM',
    openaiHint: 'Sans le /v1 à la fin.',
    mcp: 'Serveur MCP',
    mcpHint: 'L’adresse complète, telle qu’un client MCP la recevrait.',
    other: 'Autre chose',
    class: 'Sous quoi les applications le connaissent',
    classHint: 'Les applications le cherchent ainsi. Voyez ce que demande la vôtre.',
    name: 'Nom',
    address: 'Adresse',
    addressHint: 'Un service sur cet ordinateur se trouve à host.docker.internal, pas à localhost.',
    header: 'En-tête pour la clé',
    key: 'Clé',
    keyUnchanged: 'Inchangée',
    keyHint: 'Envoyée telle quelle. Vos applications ne la voient jamais.',
    withoutKey: 'Sans clé',
    needsKey: 'Le service a besoin d’une clé',
  },
  tested: {
    answers: 'Il répond. Seule une application peut dire si c’est le bon service.',
    ollama: 'Ollama {{version}} répond.',
    openai_one: 'Il répond et propose {{count}} modèle.',
    openai_many: 'Il répond et propose {{count}} modèles.',
    openai_other: 'Il répond et propose {{count}} modèles.',
    mcp: 'Le serveur MCP « {{name}} » répond.',
    bad_address: 'L’adresse ne peut pas être utilisée.',
    key_refused: 'Il répond, mais refuse la clé que vous avez saisie.',
    key_missing: 'Il répond, mais demande une clé. Saisissez-la avec le service.',
    no_answer: 'Pas de réponse à temps.',
    not_ollama: 'Il répond, mais pas comme Ollama.',
    not_openai: 'Il répond, mais pas comme un service compatible OpenAI.',
    not_mcp: 'Il répond, mais pas comme un serveur MCP.',
    elsewhere: 'Il renvoie ses visiteurs vers {{address}}. Saisissez plutôt cette adresse.',
    nothing: 'Rien ne répond à {{host}}. Le service fonctionne-t-il ?',
    nothing_container:
      'Rien ne répond à {{host}}. Ce programme fonctionne dans un conteneur, où cette adresse est le conteneur lui-même. Pour un service sur le même ordinateur, saisissez plutôt host.docker.internal, et faites en sorte que le service écoute là aussi, pas seulement sur 127.0.0.1.',
    nothing_far:
      'Rien ne répond à {{host}}. Le service fonctionne-t-il, et écoute-t-il aussi pour d’autres ordinateurs ?',
  },
  apps: {
    title: 'Applications',
    connectFirst: 'Connectez-vous d’abord à Hestia.',
    none: 'Aucune application ne peut joindre cet ordinateur.',
    link: 'Lier une application',
    mayUse: 'Peut utiliser {{names}}',
    mayUseNone: 'Ne peut utiliser aucun service',
    notUsed: 'Pas utilisée depuis le démarrage de ce programme',
    inUse: 'En cours d’utilisation, {{amount}} jusqu’ici',
    lastUsed: 'Dernière utilisation {{time}}, {{amount}} depuis le démarrage de ce programme',
    changeOne: 'Modifier ce que {{name}} peut utiliser',
    removeMeans:
      'Cette application ne pourra plus atteindre vos services, sur aucun de vos appareils. Pour la laisser entrer à nouveau, il vous faudra un nouveau code.',
    calls: 'Appels vers Internet',
    callsWaiting: 'Appels vers Internet : l’application demande une adresse',
    callsIntro:
      'De nombreux services sur Internet refusent les appels d’une application dans le navigateur. Cet ordinateur les fait à sa place, vers les adresses que vous autorisez. Hestia ne peut pas les lire.',
    name: 'Nom de l’application',
    linkMeans:
      'L’application peut faire tout ce que ces services proposent, y compris modifier et effacer. Elle peut aussi demander à appeler des adresses d’Internet par cet ordinateur. Ne liez que des applications de confiance.',
    makeCode: 'Créer un code',
    noServices: 'Il n’y a pas encore de service. Vous pourrez choisir plus tard.',
    choose: 'Elle peut utiliser',
    codeTitle: 'Scannez ceci avec l’application',
    codeMeans:
      'Ou collez-le là. Qui possède ce code peut utiliser ces services en tant que cette application. Vous ne le reverrez pas.',
  },
  security: {
    title: 'Sécurité',
    notes: 'Avis ouverts',
    noNotes: 'Aucun avis ouvert.',
    restart: 'Demander le mot de passe après un redémarrage',
    restartOn:
      'Activé. Les clés sur cet ordinateur sont chiffrées avec votre mot de passe. Après un redémarrage, vos applications ne peuvent pas le joindre tant que vous ne vous connectez pas ici.',
    restartOff:
      'Désactivé. Après un redémarrage, le programme revient de lui-même. Pour cela, ses clés sont lisibles sur le disque.',
    restartOffMeans: 'Les clés seront lisibles sur le disque de cet ordinateur.',
    turnOff: 'Désactiver',
    turnOffAsk: 'Désactiver…',
    turnOn: 'Activer',
    turnOnAsk: 'Activer…',
    certificate: 'Certificat',
    certificateMeans:
      'Le certificat que votre navigateur affiche pour ces pages doit avoir cette empreinte SHA-256. Une autre signifie que quelqu’un s’est interposé.',
    password: 'Votre mot de passe',
    changed: 'Votre mot de passe est changé. Les autres navigateurs ont été déconnectés.',
    changePassword: 'Changer le mot de passe',
    change: 'Modifier',
  },
  notes: {
    plain_http: {
      what: 'Ces pages peuvent être ouvertes depuis votre réseau sans HTTPS.',
      why: 'D’autres appareils du réseau peuvent lire avec vous : votre mot de passe et les codes qui laissent entrer une application. Avec eux, quelqu’un peut utiliser vos services.',
      step1: 'Retirez HESTIA_SIDECAR_PLAIN_HTTP des réglages de ce programme et redémarrez-le.',
      step2: 'Ouvrez désormais ces pages avec https:// et le port 7443.',
      step3: 'Changez votre mot de passe ici, car il a pu être lu.',
      step4:
        'Supprimez les applications que vous avez liées entre-temps et liez-les à nouveau, pour la même raison.',
    },
    proxy_any: {
      what: '{{names}} peuvent appeler toute adresse d’Internet par cet ordinateur.',
      why: 'Une erreur dans l’application, ou quelque chose qu’on l’a persuadée de faire, peut envoyer ce qu’elle sait à n’importe qui. Avec des adresses précises, elle ne le pourrait pas.',
      step1:
        'Dans la vue d’ensemble, appuyez sur « Me demander pour chaque adresse » pour l’application.',
      step2: 'L’application demande ce dont elle a besoin. Autorisez ces adresses là-bas.',
    },
    keys_readable: {
      what: 'Les clés de vos applications et services sont lisibles sur le disque de cet ordinateur.',
      why: 'Qui obtient le disque, une sauvegarde de celui-ci ou des droits d’administrateur ici peut se faire passer pour cet ordinateur ou pour l’une de vos applications. En échange, le programme redémarre de lui-même.',
      step1:
        'Activez « Demander le mot de passe après un redémarrage » sur cette page. Les clés seront alors chiffrées avec votre mot de passe.',
      step2:
        'Après chaque redémarrage, ouvrez ces pages et connectez-vous. Avant cela, vos applications ne peuvent pas joindre cet ordinateur.',
      step3:
        'Effacez les anciennes sauvegardes de ce programme, car les clés lisibles s’y trouvent encore.',
    },
    plain_service: {
      what: 'Ce programme atteint {{names}} par votre réseau sans HTTPS.',
      why: 'Entre cet ordinateur et l’autre, d’autres appareils du réseau peuvent lire ce que vos applications envoient et reçoivent. Jusqu’ici, tout est chiffré.',
      step1:
        'Faites fonctionner ce programme sur l’ordinateur où se trouve le service, et saisissez le service avec une adresse de cet ordinateur.',
      step2: 'Ou donnez HTTPS au service, et changez son adresse ici en https://.',
    },
  },
  errors: {
    use_https: 'Depuis un autre ordinateur, ouvrez ceci avec https:// et le port 7443.',
    wrong_origin: 'Ouvrez vous-même ces pages pour modifier quelque chose.',
    not_signed_in: 'Connectez-vous d’abord.',
    not_found: 'Cela n’existe plus. Rechargez la page.',
    bad_request: 'La page a envoyé quelque chose d’inattendu.',
    too_many: 'Trop de tentatives. Attendez une minute.',
    already_set_up: 'Il y a déjà un mot de passe. Connectez-vous avec lui.',
    setup_code_wrong: 'Ce n’est pas le code d’installation actuel.',
    password_wrong: 'Ce n’est pas le mot de passe.',
    password_short:
      'Utilisez au moins 12 caractères. Quelques mots pris au hasard se retiennent facilement.',
    fixed: 'Les services viennent du fichier de configuration. Modifiez-les là.',
    bad_name: 'Donnez-lui un nom de 60 caractères au plus.',
    name_taken: 'Ce nom existe déjà.',
    bad_address:
      'Saisissez l’adresse complète, comme http://192.168.1.5:11434, sans nom d’utilisateur ni point d’interrogation.',
    bad_class: 'Un type à vous commence par x::, comme x::weather.',
    bad_header:
      'Saisissez le nom de l’en-tête et la clé en lettres, chiffres et signes simples. Après une nouvelle adresse, la clé doit être saisie à nouveau.',
    no_home: 'Connectez d’abord ce programme à Hestia.',
    has_home:
      'Ce programme est déjà connecté. Mettez d’abord fin à cette connexion pour en utiliser une autre.',
    code_malformed:
      'Ce n’est pas un code de liaison domestique. Ajoutez-en une dans votre compte Hestia et copiez le code entier.',
    code_plain_http:
      'Le code indique une adresse sans https. Seul cet ordinateur peut s’en passer.',
    code_unreachable: 'Le serveur indiqué dans le code est injoignable d’ici.',
    code_gone: 'Ce code a déjà été utilisé ou est trop ancien. Créez-en un nouveau dans Hestia.',
    code_elsewhere:
      'Le serveur indiqué dans le code a répondu, mais pas comme un Hestia avec des liaisons domestiques.',
  },
} satisfies Messages<typeof en>;
