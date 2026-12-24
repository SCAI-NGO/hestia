// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/fr';
import type en from './en.ts';

export default {
  ui,
  password: {
    label: 'Mot de passe',
    again: 'Mot de passe, encore une fois',
    hint: 'Au moins {{least}} caractères.',
    short: 'Le mot de passe doit comporter au moins {{least}} caractères.',
    mismatch: 'Les deux mots de passe sont différents.',
    meaning:
      'Ce mot de passe vous connecte. Il ne déverrouille pas les données de vos applications : chacune garde sa propre clé.',
    own: 'Votre propre mot de passe',
    ownHint: 'Pour que personne d’autre ne le fasse devant votre écran.',
    change: 'Changer le mot de passe…',
    changeMeans:
      'Vous serez déconnecté de Hestia dans tous les autres navigateurs. Vos applications restent connectées : si quelqu’un d’autre avait votre mot de passe, passez-les en revue et supprimez ce que vous ne connaissez pas.',
    old: 'Mot de passe actuel',
    changed: 'Le mot de passe est changé.',
  },
  username: 'Nom d’utilisateur',
  createAccount: 'Créer un compte',
  creating: 'Création du compte…',
  createTitle: 'Créez votre compte',
  setup: {
    intro: 'Ce serveur est nouveau. Qui possède son jeton d’installation crée le compte.',
    token: 'Jeton d’installation',
    tokenHint:
      'Il se trouve dans le journal du serveur. Chaque démarrage du serveur en crée un nouveau.',
  },
  signIn: {
    title: 'Se connecter',
    busy: 'Connexion…',
    noCookies:
      'Votre mot de passe est correct, mais votre navigateur ne vous garde pas connecté. Ce site a besoin de cookies : autorisez-les et reconnectez-vous.',
    noCookiesAtSetup:
      'Votre compte existe, mais votre navigateur ne vous garde pas connecté. Ce site a besoin de cookies : autorisez-les et connectez-vous.',
  },
  join: {
    gone: 'Ce lien ne fonctionne pas',
    cut: 'Il manque une partie du lien. Ouvrez-le à nouveau ou demandez-en un autre.',
    haveAccount: 'J’ai un compte ici',
    renewTitle: 'Définir un nouveau mot de passe',
    renewIntro:
      'Pour votre compte <name/>. Vous serez déconnecté partout ailleurs et vos applications devront être reconnectées. Ce que vous avez enregistré reste, et seule la phrase secrète ou la clé de récupération de vos applications l’ouvre.',
    intro:
      'Vous êtes invité sur {{server}}. Vos applications y gardent leurs données chiffrées : personne d’autre sur ce serveur ne peut les lire, pas même la personne qui le gère.',
    signedInAs:
      'Dans ce navigateur, vous êtes connecté en tant que {{name}}. Si vous continuez, {{name}} sera déconnecté ici.',
    usernameHint: 'Les administrateurs le voient. Personne d’autre.',
    renew: 'Définir le mot de passe',
  },
  approve: {
    title: 'Laisser entrer cette application ?',
    impossible: 'Impossible de répondre à cette demande',
    changed:
      'Quelque chose a changé depuis l’ouverture de cette page. Relisez-la avant de décider.',
    address: 'Adresse de l’application',
    domain: 'Enregistre ses données sous',
    rights: 'Ce qu’elle peut faire',
    name: 'L’application se nomme « <name/> ». Personne n’a vérifié ce nom.',
    others_one: 'Une autre adresse utilise ce domaine',
    others_many: 'D’autres adresses utilisent ce domaine',
    others_other: 'D’autres adresses utilisent ce domaine',
    othersMean: '<app/> pourra lire et modifier tout ce que <other/> a enregistré.',
    decline: 'Refuser',
    allow: 'Autoriser',
    scopes: {
      records:
        'Enregistrer et lire ses données ici. Ce serveur ne peut pas en lire le contenu si l’application le chiffre.',
      blobs:
        'Enregistrer et lire des fichiers ici. Il en va de même pour eux : ce serveur ne peut pas lire ce qui est chiffré.',
      proxy:
        'Appeler des adresses d’Internet par ce serveur, chacune seulement une fois que vous l’avez autorisée. Ce serveur voit ce qui passe, mais ne garde rien.',
      link: 'Voir les noms de vos liaisons domestiques et s’y connecter. Ce qu’elle peut y utiliser, vous le décidez sur cet ordinateur. Ce serveur ne peut pas lire ce qui passe.',
    },
  },
  home: {
    title: 'Vous êtes connecté',
    username: 'Votre nom d’utilisateur est <name/>.',
    removed:
      'Un administrateur a supprimé ce compte. Jusqu’au {{day}}, vos applications peuvent encore lire ce que vous avez enregistré : ouvrez-les et emportez-le. Elles ne peuvent rien enregistrer de nouveau. Après ce jour, tout sera effacé.',
    open: 'Ouvrir {{address}}',
    signOut: 'Se déconnecter',
  },
  apps: {
    title: 'Applications connectées',
    none: 'Aucune application n’a accès à vos données.',
    name: 'Se nomme « <name/> » et enregistre ses données sous <domain/>',
    since: 'Depuis le {{day}}',
    sinceIn_one: 'Depuis le {{day}}, dans {{count}} navigateur',
    sinceIn_many: 'Depuis le {{day}}, dans {{count}} navigateurs',
    sinceIn_other: 'Depuis le {{day}}, dans {{count}} navigateurs',
    removeMeans:
      'Cette application n’aura plus accès à vos données sur Hestia, sur aucun de vos appareils. Ce qu’elle a enregistré ici reste. Vous serez déconnecté de Hestia dans tous les autres navigateurs, afin qu’aucun ne puisse la laisser entrer à nouveau sans votre mot de passe.',
  },
  stored: {
    title: 'Ce que vos applications ont enregistré',
    sum: 'En tout {{amount}}, chiffrés.',
    of: '{{amount}} sur {{limit}}',
    filling: 'Votre espace se remplit.',
    nearlyFull:
      'Il ne vous reste presque plus de place. Bientôt, vos applications ne pourront plus rien enregistrer de nouveau.',
    full: 'Il ne vous reste plus de place. Vos applications peuvent encore lire et effacer, mais rien enregistrer de nouveau.',
    deleteAsk: 'Effacer…',
    deleteOne: 'Effacer ce qui est enregistré sous {{domain}}',
    delete: 'Tout effacer',
    deleteMeans:
      'Tout ce qui est enregistré sous cette adresse sera effacé ici pour de bon, avec les clés correspondantes. Seule une sauvegarde du serveur le contiendra encore.',
    deleteDevices:
      'Chaque application qui l’utilise perd son accès. Si vous en laissez entrer une à nouveau, elle repart de zéro. Un appareil qui a encore les données pourra alors les enregistrer de nouveau : effacez-les là aussi si vous voulez qu’elles disparaissent.',
    deleted: 'Ce qui était enregistré sous {{domain}} est effacé.',
  },
  server: {
    title: 'Ce serveur',
    version: 'Hestia {{version}}',
    free: '{{amount}} libres sur son disque.',
    filling: 'Le disque se remplit.',
    full: 'Le disque est pratiquement plein. Rien de nouveau n’est enregistré tant qu’il n’y a pas de place. La lecture et l’effacement continuent.',
    lastBackup: 'Dernière sauvegarde : {{day}}.',
    noBackup: 'Il n’y a pas encore eu de sauvegarde.',
    backUp:
      'Faites une sauvegarde régulièrement, et avant chaque mise à jour. Le manuel explique comment.',
  },
  homes: {
    title: 'Liaisons domestiques',
    intro:
      'Permettez à vos applications d’utiliser des services sur votre propre ordinateur, comme Ollama. Ce serveur transmet ce qu’il ne peut pas lire.',
    code: 'Collez ce code dans le programme sur votre ordinateur dans les dix minutes. Il fonctionne une seule fois, et vous ne le reverrez pas ici.',
    waiting: 'En attente de son code',
    online: 'En ligne',
    offline: 'Hors ligne',
    removeMeans: 'Vos applications ne pourront plus joindre cet ordinateur. Rien n’y est effacé.',
    add: 'Ajouter une liaison domestique',
    name: 'Nom de l’ordinateur',
    makeCode: 'Créer un code',
  },
  targets: {
    title: 'Adresses appelées par vos applications',
    intro:
      'De nombreux services refusent les appels d’une application dans le navigateur. Ce serveur les fait à sa place, vers les adresses que vous autorisez. Il voit ce qui passe, mais ne garde rien.',
    unused: 'Aucune application ne s’en sert actuellement.',
    domain: 'Enregistre ses données sous <domain/>',
    any: {
      what: 'Les applications de {{domains}} peuvent appeler toute adresse publique.',
      why: 'Une erreur dans l’application, ou quelque chose qu’on l’a persuadée de faire, peut envoyer ce qu’elle sait à n’importe qui. Avec des adresses précises, elle ne le pourrait pas.',
      step1: 'Appuyez ci-dessous sur « Me demander pour chaque adresse ».',
      step2: 'L’application demande ce dont elle a besoin. Autorisez ces adresses ici.',
    },
    home: {
      what: 'Avec votre liaison domestique, votre propre ordinateur pourrait faire ces appels.',
      why: 'Ce serveur voit ce qui passe ici, y compris les clés pour les adresses, même s’il n’en garde rien. Par votre liaison domestique, il ne voit rien.',
      step1: 'Dans l’application, choisissez votre ordinateur pour ces appels.',
      step2: 'Supprimez ensuite les adresses ici.',
    },
  },
  people: {
    title: 'Personnes',
    account: 'Votre compte',
    intro:
      'Chacun a ici son propre espace. Vous décidez qui entre. Ce que les personnes enregistrent est chiffré, pour vous aussi.',
    invite: 'Inviter quelqu’un',
    openLinks: 'Liens ouverts',
    someoneNew: 'Quelqu’un de nouveau',
    renews: 'Nouveau lien de connexion, jusqu’au {{day}}',
    invitedMember: 'Invitation comme membre, jusqu’au {{day}}',
    invitedAdmin: 'Invitation comme administrateur, jusqu’au {{day}}',
    withdraw: 'Retirer',
    withdrawFor: 'Retirer le lien : {{name}}',
    withdrawn: 'Le lien ne fonctionne plus.',
    here: 'Qui est ici',
    limit: 'Espace…',
    limitOne: 'Espace pour {{name}}',
    limitIn: 'Combien cette personne peut enregistrer, en Go',
    limitHint: 'Vide : autant qu’il y a de place.',
    limitHintUsual: 'Vide : comme tout le monde ici, {{amount}}.',
    limited: 'L’espace pour {{name}} est défini.',
    you: '{{name}} (vous)',
    since: 'Depuis le {{day}}, {{amount}} enregistrés',
    change: 'Modifier…',
    changeOne: 'Modifier {{name}}',
    admin: 'Administrateur',
    member: 'Membre',
    suspendedAdmin: 'Administrateur, suspendu',
    suspendedMember: 'Membre, suspendu',
    removed: 'Supprimé. Peut encore lire jusqu’au {{day}}, puis tout sera effacé',
    log: 'Ce qui a été fait',
    noLog: 'Rien pour l’instant.',
    linkReady: 'Le lien est prêt.',
    linkFor: 'Envoyez ce lien à {{name}}, ou faites-le scanner.',
    linkForNew: 'Envoyez ce lien à la personne, ou faites-le scanner.',
    linkOnce:
      'Il fonctionne une seule fois, pour la première personne qui l’utilise, et vous ne le reverrez pas ici.',
    makeLink: 'Créer un lien',
    suggested: 'Nom d’utilisateur, si vous voulez',
    suggestedHint: 'Une suggestion. La personne peut en choisir un autre.',
    role: 'Rôle',
    adminHint: 'Peut tout faire sur cette page, comme vous.',
    works: 'Le lien fonctionne pendant',
    days_one: '{{count}} jour',
    days_many: '{{count}} jours',
    days_other: '{{count}} jours',
    confirm: 'Confirmer',
    what: 'Que faire de {{name}}',
    actions: {
      link: 'Nouveau lien de connexion',
      linkHint:
        'Pour un mot de passe oublié. Dès qu’il est utilisé, toutes les autres connexions et tous les accès d’applications de cette personne prennent fin.',
      remove: 'Supprimer',
      removeHint:
        'Peut encore se connecter et lire pendant 30 jours, pour tout emporter, mais rien enregistrer. Ensuite, tout est effacé. Si la personne doit sortir tout de suite, suspendez-la.',
      takeBack: 'Reprendre',
      takeBackHint:
        'Peut de nouveau enregistrer. Tout ce que la personne a enregistré est encore là.',
      reinstate: 'Rétablir',
      reinstateHint:
        'Peut se reconnecter et retrouve tout ce qui a été enregistré. Ses applications devront être reconnectées.',
      makeMember: 'Rendre membre',
      makeMemberHint: 'Ne pourra plus modifier les personnes.',
      makeAdmin: 'Nommer administrateur',
      makeAdminHint: 'Peut tout faire ici, comme vous.',
      suspend: 'Suspendre',
      suspendHint:
        'Est déconnecté partout, et ses applications n’atteignent plus rien ici, dès maintenant. Ce qui a été enregistré est conservé jusqu’à ce que vous rétablissiez ou supprimiez la personne.',
    },
    results: {
      suspend: '{{name}} est suspendu.',
      reinstate: '{{name}} est de retour.',
      remove: '{{name}} est supprimé.',
      make_admin: '{{name}} est maintenant administrateur.',
      make_member: '{{name}} est maintenant membre.',
    },
    someone: 'Quelqu’un',
    someoneGone: 'quelqu’un qui n’est plus là',
    events: {
      invited: '<actor/> a créé une invitation',
      uninvited: '<actor/> a retiré un lien',
      joined: '<actor/> a rejoint le serveur',
      suspended: '<actor/> a suspendu <subject/>',
      reinstated: '<actor/> a rétabli <subject/>',
      removed: '<actor/> a supprimé <subject/>',
      made_admin: '<actor/> a nommé <subject/> administrateur',
      made_member: '<actor/> a rendu <subject/> membre',
      limited: '<actor/> a défini combien <subject/> peut enregistrer',
      link_made: '<actor/> a créé un lien de connexion pour <subject/>',
      link_used: '<actor/> a défini un nouveau mot de passe',
    },
  },
  errors: {
    bad_request: 'La demande n’a pas la forme attendue.',
    too_large: 'La demande est trop volumineuse.',
    too_many_requests: 'Trop de tentatives. Attendez une minute.',
    wrong_origin: 'Ouvrez cette page à l’adresse du serveur.',
    not_found: 'Cela n’existe plus. Rechargez la page.',
    not_signed_in: 'Connectez-vous d’abord.',
    read_only: 'Ce compte a été supprimé. Il peut seulement lire ce qu’il a enregistré.',
    flow_gone: 'Cela a pris trop de temps. Recommencez.',
    already_set_up: 'Ce serveur a déjà son compte.',
    setup_token_wrong:
      'Ce n’est pas le jeton d’installation actuel. Le serveur l’affiche à son démarrage.',
    bad_username:
      'Un nom d’utilisateur comporte de 1 à 64 lettres, chiffres, points, tirets bas ou traits d’union.',
    username_taken: 'Quelqu’un a déjà ce nom d’utilisateur ici. Choisissez-en un autre.',
    login_failed: 'Le nom d’utilisateur ou le mot de passe est incorrect.',
    password_wrong: 'Ce n’est pas votre mot de passe.',
    not_confirmed: 'Saisissez à nouveau votre mot de passe pour confirmer.',
    not_admin: 'Seul un administrateur peut faire cela.',
    yourself:
      'Vous ne pouvez pas modifier votre propre compte ici. Un autre administrateur le peut.',
    bad_limit: 'Indiquez un nombre supérieur à 0, comme 10 ou 0,5, ou laissez le champ vide.',
    disk_full: 'Le disque du serveur est plein. La personne qui le gère doit faire de la place.',
    person_changed: 'Ce compte a changé depuis l’ouverture de la page. Regardez-le à nouveau.',
    person_suspended: 'Cette personne est suspendue. Rétablissez-la d’abord.',
    invitation_gone: 'Ce lien a déjà été utilisé, a expiré ou a été retiré. Demandez-en un autre.',
    request_changed:
      'Quelque chose a changé depuis l’ouverture de cette page. Chargez-la à nouveau.',
    unknown_client: 'Cette demande a expiré. Retournez à l’application et reconnectez-la.',
    redirect_mismatch:
      'L’application veut recevoir la réponse à une adresse qu’elle n’a pas déclarée.',
    scope_not_allowed: 'L’application demande des droits qu’elle n’a pas déclarés.',
    too_many_homes: 'Il y a trop de liaisons domestiques. Supprimez-en une d’abord.',
    bad_target:
      'Une adresse ressemble à https://api.example.com, sans chemin, et se trouve sur Internet.',
    not_asked: 'Plus aucune application n’attend cette adresse.',
  },
} satisfies Messages<typeof en>;
