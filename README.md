# Sala de Leitura (DuoHQ)

Aplicativo de leitura simultânea de HQs e livros (**PDF**, **CBZ**, **CBR** e **EPUB**) em tempo real com amigos — **100% P2P via WebRTC (PeerJS)**, sem servidor próprio. Funciona como **PWA** no GitHub Pages (iPhone, Android e Desktop) e pode ser empacotado como **APK Android** via Capacitor, com build e publicação automatizados no GitHub Actions.

## Funcionalidades Principais

- **Topologia Estrela P2P (PeerJS):** o criador da sala atua como Host (única fonte de verdade para participantes, documento/edição ativa, playlist, modo, página atual, votos e chat).
- **Pastas e Arquivos no Google Drive:** cole o link de uma **pasta** (`/drive/folders/<ID>`) ou de um **arquivo único** (`/file/d/<ID>`, `open?id=`, `uc?id=` ou ID direto). O app lista arquivos `.pdf`, `.cbz`, `.cbr` e `.epub` com paginação, **ordenação numérica natural** (`#2` antes de `#10`) e download paralelo direto da Drive API em cada aparelho.
- **Playlists Locais (Múltiplos Arquivos / Pasta):** no dispositivo, o Host pode selecionar vários arquivos de uma vez (Android/iOS/Desktop) ou uma pasta inteira (desktop compatível). Os arquivos ficam apenas na memória do Host — **somente a edição aberta** é enviada via WebRTC em chunks de 64 KB. O app também salva localmente a última página lida por nome de arquivo para oferecer retomada rápida.
- **Lista de Edições & Avanço Automático:** o botão `Ed. X/Y` na barra superior abre o painel de edições (`EditionDrawer`), onde o Host troca a edição para toda a sala (revogando `ObjectURL`s da edição anterior e zerando votos/zoom). Na última página de uma edição, se existir próxima na playlist, o avanço acontece por voto unânime em *"Próxima página"* ou pelo botão **"Próxima edição →"** do Host.
- **Salvamento na URL e Retomada ("Copiar link de onde paramos"):**
  - Pasta do Google Drive: `?pasta=<FOLDER_ID>&edicao=<N>&pagina=<P>`
  - Arquivo único do Google Drive: `?arquivo=<FILE_ID>&pagina=<P>`
  - Convite ao vivo da sala: `?sala=<CODIGO>&pasta=<FOLDER_ID>&edicao=<N>&pagina=<P>` (ou com `arquivo=`).
  - A barra superior (e o painel de edições / pílula inferior no celular) possui o botão **"Copiar link de onde paramos"**, que copia o link limpo **sem** `sala=`. Abrir esse link depois exibe **"Leitura pronta para continuar"** com o botão **"Criar sala e continuar daqui"**, já abrindo sincronizado na edição e página salvas.
  - O botão **"Convidar para sala"** copia o link com `?sala=DUO-XXXX` usando `VITE_PUBLIC_URL` (para que links copiados no APK Android abram no GitHub Pages).
- **Códigos `DUO-XXXX` e Retorno do Host:** salas criadas ficam salvas localmente (`localStorage`, até 8 salas) para retornar como Host pelo card **"Sua sala salva"** ou pelo próprio link `?sala=DUO-XXXX`.
- **Chat em Tempo Real (Efêmero):** chat lateral em memória com badge de não lidas e prévia clicável quando fechado.
- **Votação Unânime nas Bordas (Modo Página):**
  - Toque curto nos **15% da borda direita** vota para *Próxima página* (ou *Próx. edição* na última página).
  - Toque curto nos **15% da borda esquerda** vota para *Página anterior*.
  - Repetir o toque na mesma borda cancela o voto próprio.
  - Toque curto no **centro (70%)** exibe/oculta a barra superior; duplo toque alterna zoom local (`1x` ↔ `2.2x`).
- **Parsers Locais (sem CDN externo):**
  - **PDF:** `pdfjs-dist` com worker local empacotado pelo Vite.
  - **CBZ:** `jszip` com ordenação numérica natural e limpeza de `ObjectURL`s.
  - **CBR:** `node-unrar-js` (`unrar.wasm` local em precache offline) + fallback automático para arquivos `.cbr` com cabeçalho ZIP.
  - **EPUB:** `epubjs` em modo paginado escuro com capítulos.
- **Resiliência Mobile & Desktop:** `Screen Wake Lock`, reconexão em `visibilitychange`, e atalhos desktop (`←` / `→` votar, `Esc` cancelar voto, `+` / `−` / `0` zoom).

---

## Como Compartilhar uma Pasta do Google Drive

1. No Google Drive, crie ou abra a pasta contendo os arquivos `.pdf`, `.cbz`, `.cbr` ou `.epub` (evite colocar em subpastas — cole sempre o link da pasta onde estão os arquivos).
2. Clique com o botão direito na pasta → **Compartilhar**.
3. Em **Acesso geral**, selecione **"Qualquer pessoa com o link"** com papel **"Leitor"**.
4. Copie o link da pasta (ex.: `https://drive.google.com/drive/folders/...`) e cole na aba **"Link do Google Drive"** dentro da sala.
5. Para continuar lendo em outro dia, toque em **"Copiar link de onde paramos"** (ícone de marcador). Guarde esse link nos favoritos ou envie para o grupo — ao abrir, basta clicar em **"Criar sala e continuar daqui"** para retomar na mesma edição e página.

---

## Como Rodar Localmente

Requisitos: **Node.js 20+** e **npm**.

```bash
npm install
npm run dev
```

Outros comandos:

```bash
npm run typecheck   # Verifica tipos TypeScript
npm test            # Executa testes unitários (Vitest)
npm run build       # Gera bundle de produção + PWA em dist/
npm run preview     # Pré-visualiza dist/ localmente
```

### Variáveis de Ambiente

Copie `.env.example` para `.env.local`:

```env
VITE_PUBLIC_URL=https://seu-usuario.github.io/DuoHQ
VITE_GOOGLE_DRIVE_API_KEY=sua_chave_google_drive_api_v3
# Opcional: TURN dinâmico do Metered.ca para conectar 4G/5G com Wi-Fi
VITE_METERED_DOMAIN=seu-app.metered.live
VITE_METERED_API_KEY=sua_chave_metered
VITE_TURN_SERVERS_JSON=
```

---

## Configurar GitHub Pages e APK Android

1. No GitHub: **Settings → Pages → Source: GitHub Actions**.
2. Em **Settings → Secrets and variables → Actions → Variables**, defina:
   - `VITE_PUBLIC_URL` (ex.: `https://zlucskywalker.github.io/DuoHQ`).
   - `VITE_GOOGLE_DRIVE_API_KEY` *(necessária para arquivos e pastas do Google Drive)*.
   - `VITE_METERED_DOMAIN` *(ex.: `seu-app.metered.live`)* e `VITE_METERED_API_KEY` *(opcional, recomendado para conexões P2P confiáveis entre 4G/5G e Wi-Fi via `getIceServers()`)* — ou `VITE_TURN_SERVERS_JSON` (array JSON `RTCIceServer[]`).
3. No app, toque no ícone de participantes/status no topo para abrir o painel de **Diagnóstico P2P** (Peer local, signaling, estado ICE, status do TURN Metered e último erro).
4. Push na `main` dispara `.github/workflows/deploy-pages.yml`.
5. Tags `v*` (ou disparo manual em **Actions → Build Android APK**) geram `sala-de-leitura.apk` via Capacitor + Gradle em uma GitHub Release.
