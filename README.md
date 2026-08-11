# Provas Online — servidor + site

Sistema web para professoras aplicarem provas online: você anexa um documento com as questões, o site monta o questionário automaticamente, os alunos respondem em uma tela com bloqueio anti-saída, e você acompanha notas e respostas dissertativas em um painel separado.

Este é o **backend + site**. Ele também serve de API para o **app de celular** (pasta `../prova-online-mobile`), que usa exatamente as mesmas rotas. Backend em **Postgres (Supabase)**, publicado no **Netlify** (Netlify Functions).

## Funcionalidades

- Professora cria conta, cria "salas" (turmas) com um **código** e uma **senha de acesso**.
- Professora anexa um documento (`.docx`, `.pdf` ou `.txt`) com as questões; o sistema extrai automaticamente as perguntas de múltipla escolha e dissertativas e monta o questionário.
- Aluno entra com **nome + código da sala + senha da sala**, escolhe a prova da sua sala e responde.
- Enquanto a prova está em andamento, o site entra em tela cheia e monitora a aba/janela. Se o aluno trocar de aba, minimizar, sair da tela cheia ou fechar a janela, **a prova é encerrada e enviada automaticamente** com as respostas dadas até aquele momento. (No app de celular, sair do app durante a prova tem o mesmo efeito.)
- Múltipla escolha é corrigida automaticamente. Dissertativas ficam salvas para a professora ler e atribuir nota manualmente em um painel separado.
- Painel da professora mostra, por prova: cada aluno, status (em andamento / concluída / encerrada por sair da tela), nota, todas as respostas e um campo para pontuar as dissertativas.

## Formato do documento de questões

```
1. Qual é a capital da França?
a) Londres
b) Paris
c) Roma
d) Berlim
Resposta: b

2. [Dissertativa] Explique o conceito de fotossíntese.
Pontos: 3

3. Quanto é 2 + 2?
a) 3
b) 4
Resposta: b
```

A linha `Pontos: <número>` é opcional em qualquer questão; se não for informada, a questão vale 1 ponto por padrão. Um arquivo de exemplo está em `exemplo-questoes.txt`.

A extração **não usa inteligência artificial** — segue esse formato de texto. Revise o documento antes de enviar.

## Como rodar localmente

Pré-requisitos: [Node.js](https://nodejs.org) 18+ e um banco Postgres (o mesmo do Supabase funciona local também).

```bash
cd prova-online
npm install
cp .env.example .env   # preencha DATABASE_URL com a connection string do Supabase
npm start
```

Acesse `http://localhost:3000`. Para alunos em outros dispositivos da mesma rede (ex: sala de aula, ou o app de celular via Expo Go), descubra o IP local da sua máquina (ex: `192.168.0.10`) e use `http://192.168.0.10:3000`.

## API usada pelo app mobile

A API usa autenticação por token (`Authorization: Bearer <token>`) — tanto o site (token em `localStorage`, veja `public/js/auth.js`) quanto o app mobile (token em `AsyncStorage`) usam o mesmo mecanismo, retornado nos endpoints:

- `POST /api/professora/registrar` e `POST /api/professora/login` → devolvem `{ token }`
- `POST /api/aluno/entrar` → devolve `{ token }`

Todas as demais rotas (`/api/professora/...`, `/api/aluno/...`) funcionam de forma idêntica para o site e para o app.

## Deploy: Supabase (banco de dados) + Netlify (servidor/site)

Este projeto já está configurado e pronto para essa combinação. O que já foi feito por aqui (via os conectores do Supabase e do Netlify):

1. **Projeto Supabase criado** (`juliabeatrizcb's Project`, região `sa-east-1`) com as 7 tabelas do app (`professoras`, `salas`, `provas`, `questoes`, `tentativas`, `respostas`, `tokens`) já criadas via migration, e Row Level Security habilitada em todas (bloqueia a API REST pública do Supabase — o app não a usa, conecta direto via Postgres).
2. **Site Netlify criado**: `prova-online-julia` → `https://prova-online-julia.netlify.app`.
3. **Variável de ambiente `DATABASE_URL` configurada** no Netlify, apontando para o "Transaction pooler" do Supabase (porta 6543 — recomendado para funções serverless).

### O que falta: subir o código

Por segurança, meu ambiente aqui não tem acesso liberado para publicar o código diretamente — esse último passo precisa rodar na sua máquina (ela tem acesso total à internet, ao contrário do meu sandbox). É um único comando:

```bash
cd prova-online
npm install
npx -y @netlify/mcp@latest --site-id e4b3055c-b81e-4d9d-b192-f46bd580ba19 --proxy-path "COLE_AQUI_A_URL_QUE_TE_PASSEI_NO_CHAT"
```

(Peça a URL completa do `--proxy-path` sempre que for rodar esse comando — ela é de uso único e expira. Se preferir, também dá pra publicar puxando o repositório do GitHub direto na interface do Netlify: **Add new project → Import from Git**, com Build command `npm install`, Publish directory `public`, Functions directory `netlify/functions` — o `netlify.toml` já traz tudo isso configurado.)

Depois do deploy, o site fica em `https://prova-online-julia.netlify.app`, e é essa URL que você usa na tela inicial do app de celular.

### Referência: como o Supabase/Netlify foram configurados (se precisar refazer do zero)

1. No Supabase: crie um projeto → rode o SQL de `db.js` (constante `SQL_SCHEMA`) no SQL Editor → habilite RLS em todas as tabelas (sem policies, já que o app conecta como dono das tabelas via connection string, não pela API REST).
2. Pegue a connection string em **Settings → Database → Connection string → aba "Transaction pooler"**.
3. No Netlify: crie um site → em **Site configuration → Environment variables**, adicione `DATABASE_URL` com essa connection string.
4. Publique o código (via `netlify deploy` a partir da pasta do projeto, ou conectando um repositório Git).

**Por que não Vercel/outras serverless "puras" sem banco externo:** o app precisa de um banco que persista entre requisições — por isso Postgres gerenciado (Supabase) em vez de arquivo local. O Netlify Functions serve bem a parte do servidor porque toda a persistência já não depende mais do disco da função.

## Segurança e limites

- Senhas de professora usam hash bcrypt. A senha do banco (Supabase) fica só na variável de ambiente do Netlify, nunca no código.
- A senha da sala é um "código de convite" simples da turma, não uma conta individual do aluno.
- "Sair da tela" é detectado por: troca de aba, minimizar, perder foco, sair da tela cheia, fechar/recarregar a página (no app: ir para segundo plano). Um recarregamento acidental também encerra a prova — avise os alunos antes.
- Nenhum sistema bloqueia 100% das formas de cola (ex: segundo dispositivo ao lado); isso reduz a cola pela mesma tela, não substitui supervisão presencial em provas de alto risco.

## Estrutura

```
prova-online/
├── app.js                    app Express (rotas + middlewares), sem app.listen()
├── server.js                  ponto de entrada para rodar localmente (usa app.js)
├── netlify.toml                config do Netlify (publish=public, functions, redirects /api/*)
├── netlify/functions/api.js    empacota app.js com serverless-http para rodar no Netlify
├── db.js                        conexão Postgres (pg), schema e helper de transação
├── routes/professora.js        contas, salas, upload de provas, resultados/correção
├── routes/aluno.js              entrada na sala, responder e finalizar prova
├── utils/parser.js              extrai questões de .docx / .pdf / .txt
├── utils/notas.js                recalcula nota final da tentativa
├── middleware/auth.js           autenticação por token (Authorization: Bearer)
└── public/                       site (HTML/CSS/JS) + public/js/auth.js (token em localStorage)
```
