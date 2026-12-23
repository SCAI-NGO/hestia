// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from 'hestia-ui';
import ui from 'hestia-ui/locales/pt-BR';
import type en from './en.ts';

export default {
  ui,
  brand: 'Hestia em casa',
  password: {
    label: 'Senha',
    again: 'Senha novamente',
    mismatch: 'As duas senhas não são iguais.',
    current: 'Senha atual',
    'new': 'Nova senha',
    newAgain: 'Nova senha novamente',
    hint: 'Pelo menos 12 caracteres.',
  },
  enter: {
    notEncrypted:
      'Esta página chegou sem HTTPS. Outros dispositivos na sua rede podem ler a senha que você digita.',
    setUpTitle: 'Configure sua ligação com casa',
    setUpIntro:
      'Com este programa, seus aplicativos usam serviços da sua casa de qualquer lugar. Escolha uma senha, para que só você decida o que eles podem usar.',
    code: 'Código de instalação',
    codeHint: 'Você o encontra no registro deste programa.',
    passwordHint:
      'Pelo menos 12 caracteres. Não é possível redefini-la sem configurar tudo de novo.',
    setUp: 'Configurar',
    settingUp: 'Configurando…',
    signIn: 'Entrar',
    signingIn: 'Entrando…',
    signOut: 'Sair',
    locked:
      'O programa foi reiniciado e precisa da sua senha. Até lá, seus aplicativos não têm acesso a este computador.',
  },
  notSafe: 'Algo aqui não é seguro.',
  overview: 'Visão geral',
  untitled: 'Sua ligação com casa',
  connection: {
    title: 'Conexão',
    none: 'Não conectado',
    locked: 'Aguardando a senha',
    offline: 'O Hestia não está acessível agora. Tentando novamente.',
    online: 'Conectado',
    refused:
      'O Hestia não conhece mais este computador. Encerre a conexão aqui e crie um novo código lá.',
    replaced:
      'Outro programa com os mesmos dados assumiu, então este parou. Se você não iniciou nenhum, talvez alguém tenha copiado os dados: encerre a conexão e vincule seus aplicativos de novo.',
    endAsk: 'Encerrar a conexão…',
    endName: 'Encerrar a conexão com o Hestia',
    endMeans:
      'Nenhum aplicativo terá mais acesso a este computador, e todos precisarão ser vinculados de novo. Seus serviços permanecem.',
    end: 'Encerrar',
    connectTitle: 'Conectar ao Hestia',
    connectIntro:
      'Abra sua conta no Hestia, adicione lá uma ligação com casa e cole aqui o código mostrado.',
    code: 'Código do Hestia',
    connect: 'Conectar',
    connecting: 'Conectando…',
  },
  services: {
    title: 'Serviços',
    fixed: 'Eles vêm do arquivo de configuração. Altere-os lá e reinicie o programa.',
    intro: 'O que funciona na sua casa e pode ser oferecido aos seus aplicativos.',
    add: 'Adicionar um serviço',
    noKind: 'Nenhum tipo informado',
    withKey: '{{kinds}}, com uma chave em {{header}}',
    test: 'Testar',
    testing: 'Testando…',
    testOne: 'Testar {{name}}',
    change: 'Alterar',
    changeOne: 'Alterar {{name}}',
    removeMeans: 'Seus aplicativos não poderão mais usá-lo. O serviço em si não é alterado.',
    kind: 'Tipo',
    openai: 'Compatível com OpenAI, como vLLM',
    openaiHint: 'Sem o /v1 no final.',
    mcp: 'Servidor MCP',
    mcpHint: 'O endereço completo, como um cliente MCP o receberia.',
    other: 'Outra coisa',
    class: 'Como os aplicativos o conhecem',
    classHint: 'Os aplicativos o procuram por isto. Veja o que o seu pede.',
    name: 'Nome',
    address: 'Endereço',
    addressHint: 'Um serviço neste computador fica em host.docker.internal, não em localhost.',
    header: 'Cabeçalho para a chave',
    key: 'Chave',
    keyUnchanged: 'Inalterada',
    keyHint: 'Enviada exatamente como está aqui. Seus aplicativos nunca a veem.',
    withoutKey: 'Sem chave',
    needsKey: 'O serviço precisa de uma chave',
  },
  tested: {
    answers: 'Ele responde. Só um aplicativo pode dizer se é o serviço certo.',
    ollama: 'O Ollama {{version}} responde.',
    openai_one: 'Ele responde e oferece {{count}} modelo.',
    openai_many: 'Ele responde e oferece {{count}} modelos.',
    openai_other: 'Ele responde e oferece {{count}} modelos.',
    mcp: 'O servidor MCP “{{name}}” responde.',
    bad_address: 'O endereço não pode ser usado.',
    key_refused: 'Ele responde, mas recusa a chave que você digitou.',
    key_missing: 'Ele responde, mas pede uma chave. Informe-a no serviço.',
    no_answer: 'Não houve resposta a tempo.',
    not_ollama: 'Ele responde, mas não como o Ollama.',
    not_openai: 'Ele responde, mas não como um serviço compatível com OpenAI.',
    not_mcp: 'Ele responde, mas não como um servidor MCP.',
    elsewhere: 'Ele encaminha os visitantes para {{address}}. Digite esse endereço no lugar.',
    nothing: 'Nada responde em {{host}}. O serviço está funcionando?',
    nothing_container:
      'Nada responde em {{host}}. Este programa funciona em um contêiner, onde este endereço é o próprio contêiner. Para um serviço no mesmo computador, digite host.docker.internal e faça o serviço escutar lá também, não só em 127.0.0.1.',
    nothing_far:
      'Nada responde em {{host}}. O serviço está funcionando, e escuta outros computadores?',
  },
  apps: {
    title: 'Aplicativos',
    connectFirst: 'Conecte ao Hestia primeiro.',
    none: 'Nenhum aplicativo tem acesso a este computador.',
    link: 'Vincular um aplicativo',
    mayUse: 'Pode usar {{names}}',
    mayUseNone: 'Não pode usar nenhum serviço',
    notUsed: 'Não usado desde que este programa iniciou',
    inUse: 'Em uso agora, {{amount}} até o momento',
    lastUsed: 'Último uso {{time}}, {{amount}} desde que este programa iniciou',
    changeOne: 'Alterar o que {{name}} pode usar',
    removeMeans:
      'Este aplicativo não terá mais acesso aos seus serviços, em nenhum dos seus dispositivos. Para deixá-lo entrar de novo, você precisa de um novo código.',
    calls: 'Chamadas para a internet',
    callsWaiting: 'Chamadas para a internet: o aplicativo pede um endereço',
    callsIntro:
      'Muitos serviços na internet recusam chamadas de um aplicativo no navegador. Este computador as faz no lugar dele, para os endereços que você permite. O Hestia não consegue lê-las.',
    name: 'Nome do aplicativo',
    linkMeans:
      'O aplicativo pode fazer tudo o que estes serviços oferecem, inclusive alterar e excluir. Ele também pode pedir para chamar endereços da internet por este computador. Vincule apenas aplicativos em que você confia.',
    makeCode: 'Criar um código',
    noServices: 'Ainda não há nenhum serviço. Você pode escolher depois.',
    choose: 'Ele pode usar',
    codeTitle: 'Escaneie isto com o aplicativo',
    codeMeans:
      'Ou cole lá. Quem tem este código pode usar estes serviços como se fosse este aplicativo. Você não o verá de novo.',
  },
  security: {
    title: 'Segurança',
    notes: 'Avisos em aberto',
    noNotes: 'Nenhum aviso em aberto.',
    restart: 'Pedir a senha após reiniciar',
    restartOn:
      'Ativado. As chaves neste computador estão criptografadas com sua senha. Após reiniciar, seus aplicativos não têm acesso a ele até você entrar aqui.',
    restartOff:
      'Desativado. Após reiniciar, o programa volta sozinho. Para isso, as chaves dele ficam legíveis no disco.',
    restartOffMeans: 'As chaves ficarão legíveis no disco deste computador.',
    turnOff: 'Desativar',
    turnOffAsk: 'Desativar…',
    turnOn: 'Ativar',
    turnOnAsk: 'Ativar…',
    certificate: 'Certificado',
    certificateMeans:
      'O certificado que seu navegador mostra para estas páginas deve ter esta impressão digital SHA-256. Outra significa que há alguém no meio.',
    password: 'Sua senha',
    changed: 'Sua senha foi alterada. As sessões nos outros navegadores foram encerradas.',
    changePassword: 'Alterar a senha',
    change: 'Alterar',
  },
  notes: {
    plain_http: {
      what: 'Estas páginas podem ser abertas na sua rede sem HTTPS.',
      why: 'Outros dispositivos na rede podem ler tudo: sua senha e os códigos que deixam um aplicativo entrar. Com eles, alguém pode usar seus serviços.',
      step1: 'Remova HESTIA_SIDECAR_PLAIN_HTTP das configurações deste programa e reinicie-o.',
      step2: 'A partir de agora, abra estas páginas com https:// e a porta 7443.',
      step3: 'Altere sua senha aqui, porque ela pode ter sido lida.',
      step4:
        'Exclua os aplicativos que você vinculou nesse meio-tempo e vincule-os de novo, pelo mesmo motivo.',
    },
    proxy_any: {
      what: '{{names}} podem chamar qualquer endereço da internet por este computador.',
      why: 'Um erro no aplicativo, ou algo que o convenceram a fazer, pode enviar o que ele sabe para qualquer pessoa. Com endereços específicos, não poderia.',
      step1: 'Na visão geral, toque em “Perguntar a cada endereço” no aplicativo.',
      step2: 'O aplicativo pede o que precisa. Permita esses endereços lá.',
    },
    keys_readable: {
      what: 'As chaves dos seus aplicativos e serviços estão legíveis no disco deste computador.',
      why: 'Quem conseguir o disco, um backup dele ou direitos de administrador aqui pode se passar por este computador ou por um dos seus aplicativos. Em troca, o programa pode voltar sozinho após reiniciar.',
      step1:
        'Ative “Pedir a senha após reiniciar” nesta página. As chaves são então criptografadas com sua senha.',
      step2:
        'Depois de cada reinício, abra estas páginas e entre. Antes disso, seus aplicativos não têm acesso a este computador.',
      step3: 'Exclua backups antigos deste programa, porque as chaves legíveis ainda estão neles.',
    },
    plain_service: {
      what: 'Este programa acessa {{names}} pela sua rede sem HTTPS.',
      why: 'Entre este computador e o outro, outros dispositivos na rede podem ler o que seus aplicativos enviam e recebem. Até aqui, está criptografado.',
      step1:
        'Execute este programa no computador em que o serviço funciona e informe o serviço com um endereço daquele computador.',
      step2: 'Ou dê HTTPS ao serviço e altere o endereço dele aqui para https://.',
    },
  },
  errors: {
    use_https: 'De outro computador, abra com https:// e a porta 7443.',
    wrong_origin: 'Abra você mesmo estas páginas para alterar algo.',
    not_signed_in: 'Entre primeiro.',
    not_found: 'Isto não existe mais. Recarregue a página.',
    bad_request: 'A página enviou algo inesperado.',
    too_many: 'Tentativas demais. Espere um minuto.',
    already_set_up: 'Já existe uma senha. Entre com ela.',
    setup_code_wrong: 'Este não é o código de instalação atual.',
    password_wrong: 'Esta não é a senha.',
    password_short:
      'Use pelo menos 12 caracteres. Algumas palavras aleatórias são fáceis de lembrar.',
    fixed: 'Os serviços vêm do arquivo de configuração. Altere-os lá.',
    bad_name: 'Dê a ele um nome de até 60 caracteres.',
    name_taken: 'Já existe um com este nome.',
    bad_address:
      'Digite o endereço completo, como http://192.168.1.5:11434, sem nome de usuário nem ponto de interrogação.',
    bad_class: 'Um tipo próprio começa com x::, como x::weather.',
    bad_header:
      'Digite o nome do cabeçalho e a chave com letras, números e sinais simples. Depois de um novo endereço, a chave precisa ser digitada de novo.',
    no_home: 'Conecte este programa ao Hestia primeiro.',
    has_home: 'Este programa já está conectado. Encerre essa conexão primeiro para usar outra.',
    code_malformed:
      'Este não é um código de ligação com casa. Adicione uma na sua conta do Hestia e copie o código inteiro.',
    code_plain_http: 'O código indica um endereço sem https. Só este computador pode dispensá-lo.',
    code_unreachable: 'O servidor indicado no código não está acessível daqui.',
    code_gone: 'Este código já foi usado ou é antigo demais. Crie um novo no Hestia.',
    code_elsewhere:
      'O servidor indicado no código respondeu, mas não como um Hestia com ligações com casa.',
  },
} satisfies Messages<typeof en>;
