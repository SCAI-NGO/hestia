// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/es';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia en casa',
  password: {
    label: 'Contraseña',
    again: 'Contraseña otra vez',
    mismatch: 'Las dos contraseñas no son iguales.',
    current: 'Contraseña actual',
    'new': 'Contraseña nueva',
    newAgain: 'Contraseña nueva otra vez',
    hint: 'Al menos 12 caracteres.',
  },
  enter: {
    notEncrypted:
      'Esta página llegó sin HTTPS. Otros dispositivos de tu red pueden leer la contraseña que escribes.',
    setUpTitle: 'Configura tu enlace con casa',
    setUpIntro:
      'Con este programa tus aplicaciones usan desde cualquier lugar servicios de tu casa. Elige una contraseña, para que solo tú decidas qué pueden usar.',
    code: 'Código de instalación',
    codeHint: 'Lo encuentras en el registro de este programa.',
    passwordHint: 'Al menos 12 caracteres. No se puede restablecer sin configurarlo todo de nuevo.',
    setUp: 'Configurar',
    settingUp: 'Configurando…',
    signIn: 'Iniciar sesión',
    signingIn: 'Iniciando sesión…',
    signOut: 'Cerrar sesión',
    locked:
      'El programa se ha reiniciado y necesita tu contraseña. Hasta entonces tus aplicaciones no pueden acceder a este ordenador.',
  },
  notSafe: 'Algo aquí no es seguro.',
  overview: 'Resumen',
  untitled: 'Tu enlace con casa',
  connection: {
    title: 'Conexión',
    none: 'Sin conectar',
    locked: 'Esperando la contraseña',
    offline: 'Ahora no se puede contactar con Hestia. Se sigue intentando.',
    online: 'Conectado',
    refused:
      'Hestia ya no conoce este ordenador. Termina la conexión aquí y crea allí un código nuevo.',
    replaced:
      'Otro programa con los mismos datos ha tomado el relevo, así que este se ha detenido. Si no iniciaste ninguno, quizá alguien haya copiado los datos: termina la conexión y vuelve a vincular tus aplicaciones.',
    endAsk: 'Terminar la conexión…',
    endName: 'Terminar la conexión con Hestia',
    endMeans:
      'Ninguna aplicación podrá acceder ya a este ordenador, y habrá que vincularlas todas de nuevo. Tus servicios se quedan.',
    end: 'Terminarla',
    connectTitle: 'Conectar con Hestia',
    connectIntro:
      'Abre tu cuenta en Hestia, añade allí un enlace con casa y pega aquí el código que te muestra.',
    code: 'Código de Hestia',
    connect: 'Conectar',
    connecting: 'Conectando…',
  },
  services: {
    title: 'Servicios',
    fixed: 'Vienen del archivo de configuración. Cámbialos allí y reinicia el programa.',
    intro: 'Lo que funciona en tu casa y puede ofrecerse a tus aplicaciones.',
    add: 'Añadir un servicio',
    noKind: 'Sin tipo indicado',
    withKey: '{{kinds}}, con una clave en {{header}}',
    test: 'Probar',
    testing: 'Probando…',
    testOne: 'Probar {{name}}',
    change: 'Cambiar',
    changeOne: 'Cambiar {{name}}',
    removeMeans: 'Tus aplicaciones ya no podrán usarlo. El servicio en sí no se toca.',
    kind: 'Tipo',
    openai: 'Compatible con OpenAI, como vLLM',
    openaiHint: 'Sin el /v1 del final.',
    mcp: 'Servidor MCP',
    mcpHint: 'La dirección completa, como la recibiría un cliente MCP.',
    other: 'Otra cosa',
    class: 'Cómo lo conocen las aplicaciones',
    classHint: 'Las aplicaciones lo buscan por esto. Mira qué pide la tuya.',
    name: 'Nombre',
    address: 'Dirección',
    addressHint: 'Un servicio de este ordenador está en host.docker.internal, no en localhost.',
    header: 'Cabecera para la clave',
    key: 'Clave',
    keyUnchanged: 'Sin cambios',
    keyHint: 'Se envía tal como está aquí. Tus aplicaciones nunca la ven.',
    withoutKey: 'Sin clave',
    needsKey: 'El servicio necesita una clave',
  },
  tested: {
    answers: 'Responde. Solo una aplicación puede decir si es el servicio correcto.',
    ollama: 'Ollama {{version}} responde.',
    openai_one: 'Responde y ofrece {{count}} modelo.',
    openai_many: 'Responde y ofrece {{count}} modelos.',
    openai_other: 'Responde y ofrece {{count}} modelos.',
    mcp: 'El servidor MCP «{{name}}» responde.',
    bad_address: 'La dirección no se puede usar.',
    key_refused: 'Responde, pero rechaza la clave que escribiste.',
    key_missing: 'Responde, pero pide una clave. Escríbela en el servicio.',
    no_answer: 'No hubo respuesta a tiempo.',
    not_ollama: 'Responde, pero no como lo hace Ollama.',
    not_openai: 'Responde, pero no como un servicio compatible con OpenAI.',
    not_mcp: 'Responde, pero no como un servidor MCP.',
    elsewhere: 'Envía a sus visitantes a {{address}}. Escribe esa dirección en su lugar.',
    nothing: 'Nada responde en {{host}}. ¿Está funcionando el servicio?',
    nothing_container:
      'Nada responde en {{host}}. Este programa funciona en un contenedor, donde esta dirección es el propio contenedor. Para un servicio en el mismo ordenador escribe host.docker.internal y haz que el servicio escuche también ahí, no solo en 127.0.0.1.',
    nothing_far:
      'Nada responde en {{host}}. ¿Está funcionando el servicio, y escucha a otros ordenadores?',
  },
  apps: {
    title: 'Aplicaciones',
    connectFirst: 'Conecta primero con Hestia.',
    none: 'Ninguna aplicación puede acceder a este ordenador.',
    link: 'Vincular una aplicación',
    mayUse: 'Puede usar {{names}}',
    mayUseNone: 'No puede usar ningún servicio',
    notUsed: 'Sin usar desde que arrancó este programa',
    inUse: 'En uso ahora, {{amount}} hasta el momento',
    lastUsed: 'Último uso {{time}}, {{amount}} desde que arrancó este programa',
    changeOne: 'Cambiar lo que puede usar {{name}}',
    removeMeans:
      'Esta aplicación ya no podrá acceder a tus servicios, en ninguno de tus dispositivos. Para dejarla entrar de nuevo necesitas un código nuevo.',
    calls: 'Llamadas a internet',
    callsWaiting: 'Llamadas a internet: la aplicación pide una dirección',
    callsIntro:
      'Muchos servicios de internet rechazan llamadas de una aplicación en el navegador. Este ordenador las hace en su lugar, a las direcciones que permites. Hestia no puede leerlas.',
    name: 'Nombre de la aplicación',
    linkMeans:
      'La aplicación puede hacer todo lo que ofrecen estos servicios, también cambiar y eliminar. También puede pedir llamar a direcciones de internet a través de este ordenador. Vincula solo aplicaciones en las que confíes.',
    makeCode: 'Crear un código',
    noServices: 'Aún no hay ningún servicio. Puedes elegir más tarde.',
    choose: 'Puede usar',
    codeTitle: 'Escanea esto con la aplicación',
    codeMeans:
      'O pégalo allí. Quien tenga este código puede usar estos servicios como si fuera esta aplicación. No volverás a verlo.',
  },
  security: {
    title: 'Seguridad',
    notes: 'Avisos abiertos',
    noNotes: 'Ningún aviso abierto.',
    restart: 'Pedir la contraseña después de un reinicio',
    restartOn:
      'Activado. Las claves de este ordenador están cifradas con tu contraseña. Después de un reinicio tus aplicaciones no pueden acceder a él hasta que inicies sesión aquí.',
    restartOff:
      'Desactivado. Después de un reinicio el programa vuelve por sí solo. Para ello, sus claves quedan legibles en el disco.',
    restartOffMeans: 'Las claves quedarán legibles en el disco de este ordenador.',
    turnOff: 'Desactivar',
    turnOffAsk: 'Desactivar…',
    turnOn: 'Activar',
    turnOnAsk: 'Activar…',
    certificate: 'Certificado',
    certificateMeans:
      'El certificado que muestra tu navegador para estas páginas debe tener esta huella SHA-256. Otra distinta significa que hay alguien en medio.',
    password: 'Tu contraseña',
    changed: 'Tu contraseña se ha cambiado. Se ha cerrado la sesión en los demás navegadores.',
    changePassword: 'Cambiar la contraseña',
    change: 'Cambiar',
  },
  notes: {
    plain_http: {
      what: 'Estas páginas se pueden abrir desde tu red sin HTTPS.',
      why: 'Otros dispositivos de la red pueden leerlo todo: tu contraseña y los códigos que dejan entrar a una aplicación. Con eso, alguien puede usar tus servicios.',
      step1: 'Quita HESTIA_SIDECAR_PLAIN_HTTP de los ajustes de este programa y reinícialo.',
      step2: 'Abre estas páginas a partir de ahora con https:// y el puerto 7443.',
      step3: 'Cambia aquí tu contraseña, porque pueden haberla leído.',
      step4:
        'Elimina las aplicaciones que vinculaste mientras tanto y vincúlalas de nuevo, por el mismo motivo.',
    },
    proxy_any: {
      what: '{{names}} pueden llamar a cualquier dirección de internet a través de este ordenador.',
      why: 'Un error en la aplicación, o algo de lo que la hayan convencido, puede enviar lo que sabe a cualquiera. Con direcciones concretas no podría.',
      step1: 'En el resumen, pulsa «Preguntarme por cada dirección» en la aplicación.',
      step2: 'La aplicación pide lo que necesita. Permite allí esas direcciones.',
    },
    keys_readable: {
      what: 'Las claves de tus aplicaciones y servicios están legibles en el disco de este ordenador.',
      why: 'Quien consiga el disco, una copia de él o permisos de administrador aquí puede hacerse pasar por este ordenador o por una de tus aplicaciones. A cambio, el programa puede arrancar solo después de un reinicio.',
      step1:
        'Activa en esta página «Pedir la contraseña después de un reinicio». Las claves se cifran entonces con tu contraseña.',
      step2:
        'Después de cada reinicio, abre estas páginas e inicia sesión. Antes de eso, tus aplicaciones no pueden acceder a este ordenador.',
      step3:
        'Elimina las copias de seguridad antiguas de este programa, porque en ellas siguen las claves legibles.',
    },
    plain_service: {
      what: 'Este programa accede a {{names}} a través de tu red sin HTTPS.',
      why: 'Entre este ordenador y el otro, otros dispositivos de la red pueden leer lo que tus aplicaciones envían y reciben. Hasta aquí está cifrado.',
      step1:
        'Ejecuta este programa en el ordenador donde funciona el servicio, e introduce el servicio con una dirección de ese ordenador.',
      step2: 'O dale HTTPS al servicio y cambia aquí su dirección a https://.',
    },
  },
  errors: {
    use_https: 'Desde otro ordenador, abre esto con https:// y el puerto 7443.',
    wrong_origin: 'Abre tú mismo estas páginas para cambiar algo.',
    not_signed_in: 'Primero inicia sesión.',
    not_found: 'Ya no está. Recarga la página.',
    bad_request: 'La página envió algo inesperado.',
    too_many: 'Demasiados intentos. Espera un minuto.',
    already_set_up: 'Ya hay una contraseña. Inicia sesión con ella.',
    setup_code_wrong: 'Este no es el código de instalación actual.',
    password_wrong: 'Esta no es la contraseña.',
    password_short:
      'Usa al menos 12 caracteres. Unas cuantas palabras al azar son fáciles de recordar.',
    fixed: 'Los servicios vienen del archivo de configuración. Cámbialos allí.',
    bad_name: 'Ponle un nombre de 60 caracteres como máximo.',
    name_taken: 'Ya hay uno con este nombre.',
    bad_address:
      'Escribe la dirección completa, como http://192.168.1.5:11434, sin nombre de usuario ni signo de interrogación.',
    bad_class: 'Un tipo propio empieza por x::, como x::weather.',
    bad_header:
      'Escribe el nombre de la cabecera y la clave con letras, cifras y signos sencillos. Después de una dirección nueva hay que escribir la clave otra vez.',
    no_home: 'Conecta primero este programa con Hestia.',
    has_home: 'Este programa ya está conectado. Termina primero esa conexión para usar otra.',
    code_malformed:
      'Este no es un código de un enlace con casa. Añade uno en tu cuenta de Hestia y copia el código entero.',
    code_plain_http:
      'El código nombra una dirección sin https. Solo este ordenador puede prescindir de él.',
    code_unreachable: 'Desde aquí no se puede contactar con el servidor que nombra el código.',
    code_gone: 'Este código ya se usó o es demasiado antiguo. Crea uno nuevo en Hestia.',
    code_elsewhere:
      'El servidor que nombra el código respondió, pero no como un Hestia con enlaces con casa.',
  },
} satisfies Messages<typeof en>;
