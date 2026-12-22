# Sala de Leitura (DuoHQ)

Aplicativo de leitura simultânea de HQs e livros (**PDF**, **CBZ**, **CBR** e **EPUB**) em tempo real com amigos — sincronizado via **Firebase Realtime Database**, funcionando instantaneamente entre qualquer Wi-Fi, 4G/5G, iPhone (Safari), Android e APK Capacitor, com build e publicação automatizados no GitHub Actions.

## Funcionalidades Principais

- **Sincronização em Tempo Real (Firebase Realtime Database):** cada sala fica em `rooms/{ROOM_CODE}` com presença real via `onDisconnect().remove()`, votação atômica por `runTransaction`, quórum dinâmico e chat em tempo real.
- **Pastas e Arquivos no Google Drive:** cole o link de uma **pasta** (`/drive/folders/<ID>`) ou de um **arquivo único** (`/file/d/<ID>`, `open?id=`, `uc?id=` ou ID direto). O app lista arquivos `.pdf`, `.cbz`, `.cbr` e `.epub` com paginação, **ordenação numérica natural** (`#2` antes de `#10`) e download paralelo direto da Drive API em cada aparelho.
- **Playlists Locais (envio automático):** no dispositivo, o Proprietário pode selecionar vários arquivos de uma vez (Android/iOS/Desktop) ou uma pasta inteira (desktop compatível). O Proprietário envia automaticamente apenas a **edição ativa** em chunks via Firebase Realtime Database (`rooms/{ROOM_CODE}__FILES`, limite de 100 MB por arquivo) e os convidados baixam e abrem sem precisar fazer upload. Ao trocar de edição, mudar para Google Drive ou o Proprietário sair da sala, o arquivo temporário é limpo automaticamente. O app também salva localmente a última página lida por nome de arquivo para oferecer retomada rápida.
- **Lista de Edições & Avanço Automático:** o botão `Ed. X/Y` na barra superior abre o painel de edições (`EditionDrawer`), onde o Proprietário troca a edição para toda a sala (revogando `ObjectURL`s da edição anterior e zerando votos/zoom). Na última página de uma edição, se existir próxima na playlist, o avanço acontece por voto unânime em *"Próxima página"* ou pelo botão **"Próxima edição →"** do Proprietário.
- **Salvamento na URL e Retomada ("Copiar link de onde paramos"):**
  - Pasta do Google Drive: `?pasta=<FOLDER_ID>&edicao=<N>&pagina=<P>`
  - Arquivo único do Google Drive: `?arquivo=<FILE_ID>&pagina=<P>`
  - Convite ao vivo da sala: `?sala=<CODIGO>&pasta=<FOLDER_ID>&edicao=<N>&pagina=<P>` (ou com `arquivo=`).
  - O botão **"Copiar link de onde paramos"** copia o link limpo **sem** `sala=`. Abrir esse link depois exibe **"Leitura pronta para continuar"** com o botão **"Criar sala e continuar daqui"**, já abrindo sincronizado na edição e página salvas.
  - O botão **"Convidar para sala"** copia o link com `?sala=DUO-XXXX` usando `VITE_PUBLIC_URL` (para que links copiados no APK Android abram no GitHub Pages).
- **Códigos `DUO-XXXX` e Retorno do Proprietário:** salas criadas ficam salvas localmente (`localStorage`, até 8 salas) para retornar como Proprietário pelo card **"Sua sala salva"** ou pelo próprio link `?sala=DUO-XXXX`.
- **Chat em Tempo Real:** mensagens sincronizadas na sala com badge de não lidas e prévia clicável quando fechado.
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
- **Resiliência Mobile & Desktop:** `Screen Wake Lock`, reconexão automática em `visibilitychange`, `pageshow` e `online`, e atalhos desktop (`←` / `→` votar, `Esc` cancelar voto, `+` / `−` / `0` zoom).

---

## Como Compartilhar uma Pasta do Google Drive

1. No Google Drive, crie ou abra a pasta contendo os arquivos `.pdf`, `.cbz`, `.cbr` ou `.epub` (evite colocar em subpastas — cole sempre o link da pasta onde estão os arquivos).
2. Clique com o botão direito na pasta → **Compartilhar**.
3. Em **Acesso geral**, selecione **"Qualquer pessoa com o link"** com papel **"Leitor"**.
4. Copie o link da pasta (ex.: `https://drive.google.com/drive/folders/...`) e cole na aba **"Link do Google Drive"** dentro da sala.
5. Para continuar lendo em outro dia, toque em **"Copiar link de onde paramos"** (ícone de marcador).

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
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_DATABASE_URL=https://seu-projeto-default-rtdb.firebaseio.com
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_APP_ID=...
```

---

## Configurar Firebase Realtime Database

1. No Console do Firebase, crie um **Realtime Database** (modo teste para desenvolvimento ou regras específicas abaixo).
2. Regras recomendadas em **Realtime Database → Regras**:

```json
{
  "rules": {
    "rooms": {
      "$roomCode": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

> Ajuste as regras conforme sua política de segurança (ex.: restringindo tamanho/campos ou exigindo Firebase Authentication anônima caso deseje maior proteção contra escrita indevida).

---

## Configurar GitHub Pages e APK Android

1. No GitHub: **Settings → Pages → Source: GitHub Actions**.
2. Em **Settings → Secrets and variables → Actions → Variables**, defina:
   - `VITE_PUBLIC_URL` (ex.: `https://zlucskywalker.github.io/DuoHQ`).
   - `VITE_GOOGLE_DRIVE_API_KEY` *(necessária para arquivos e pastas do Google Drive)*.
   - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_PROJECT_ID` e `VITE_FIREBASE_APP_ID` *(obrigatórias para criar e entrar em salas)*.
3. No app, toque no ícone de participantes/status no topo para abrir o status do **Firebase Realtime DB** (conexão, ID local, último erro e botão **Reconectar**).
4. Push na `main` dispara `.github/workflows/deploy-pages.yml`.
5. Tags `v*` (ou disparo manual em **Actions → Build Android APK**) geram `sala-de-leitura.apk` via Capacitor + Gradle em uma GitHub Release.
