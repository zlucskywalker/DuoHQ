# Sala de Leitura

Aplicativo de leitura simultânea de HQs e livros (**PDF**, **CBZ** e **EPUB**) em tempo real com amigos — **100% P2P via WebRTC (PeerJS)**, sem servidor próprio. Funciona como **PWA** no GitHub Pages (iPhone, Android e Desktop) e pode ser empacotado como **APK Android** via Capacitor, com build e publicação automatizados no GitHub Actions.

## Funcionalidades Principais

- **Topologia Estrela P2P (PeerJS):** o criador da sala atua como Host (única fonte de verdade para participantes, documento ativo, modo, página atual e votos).
- **Transferência Direta em Chunks de 64 KB:** o Host escolhe o arquivo local e envia para todos os convidados via WebRTC DataChannel com barra de progresso e controle de backpressure.
- **Votação Unânime nas Bordas (Modo Página):**
  - Toque curto nos **15% da borda direita** vota para *Próxima página*.
  - Toque curto nos **15% da borda esquerda** vota para *Página anterior*.
  - Repetir o toque na mesma borda cancela o voto próprio.
  - Toque curto no **centro (70%)** exibe ou oculta a barra superior translúcida.
  - Duplo toque no **centro** alterna o zoom local (`1x` ↔ `2.2x`).
  - A página só muda quando **100% dos participantes ativos** concordam. Ao mudar, os votos zeram e o zoom local reseta suavemente para `1x`.
- **Quórum Dinâmico:** se alguém desconectar, é removido automaticamente da sala para nunca travar a votação.
- **Modo Rolagem / Navegação:** grade de miniaturas, capítulos (EPUB) e barra deslizante para escolher rapidamente outra página, sincronizar todos e travar novamente no Modo Página.
- **Isolamento de Interações:** zoom (pinch-to-zoom) e arraste via `react-zoom-pan-pinch` são 100% locais. Diferenciação estrita entre toque curto (`< 10px` e `< 300ms`) e arraste evita votos acidentais durante zoom ou pan.
- **Atalhos e Controles no Desktop:** `←` / `→` alternam o voto de página, `Esc` cancela o voto próprio, roda do mouse ou botões `+` / `−` na barra superior ajustam o zoom local (`0` reseta para `100%`).
- **Parsers Locais (sem CDN externo):**
  - **PDF:** `pdfjs-dist` com worker empacotado localmente pelo Vite.
  - **CBZ:** `jszip` com filtragem de imagens (`.jpg/.jpeg/.png/.webp`), ordenação numérica natural e revogação automática de Object URLs ao trocar de arquivo ou sair da sala.
  - **EPUB:** `epubjs` em modo paginado escuro com sincronização de localização e navegação por capítulos.
- **Resiliência Mobile:** API Screen Wake Lock (`navigator.wakeLock`) para manter a tela acesa durante a leitura e tentativa de reconexão automática em `visibilitychange`.
- **Convites Compatíveis com APK Android:** o botão **Copiar Link de Convite** usa `VITE_PUBLIC_URL` (com fallback para `window.location.origin + window.location.pathname`), permitindo que quem usa o APK envie links clicáveis do GitHub Pages para amigos no iPhone ou navegador.

---

## Como Rodar Localmente

Requisitos: **Node.js 20+** e **npm**.

```bash
npm install
npm run dev
```

Abra o endereço exibido no terminal (normalmente `http://localhost:5173`).

Outros comandos úteis:

```bash
npm run typecheck   # Verifica tipos TypeScript
npm test            # Executa testes unitários (Vitest)
npm run build       # Gera bundle de produção + PWA em dist/
npm run preview     # Pré-visualiza dist/ localmente
```

### Variáveis de Ambiente

Copie `.env.example` para `.env.local` se quiser configurar URL fixa de convites e carregamento via link público do Google Drive:

```env
VITE_PUBLIC_URL=https://seu-usuario.github.io/DuoHQ
VITE_GOOGLE_DRIVE_API_KEY=sua_chave_google_drive_api_v3
```

---

## Como Testar a Votação Unânime Localmente

Você tem três formas rápidas de validar o app antes do deploy:

1. **Duas abas com PeerJS (WebRTC real):** crie uma sala na primeira aba, copie o link de convite (`?sala=LEITURA-XXXX`) e abra em uma segunda aba.
2. **Duas abas em modo local (sem internet / sem sinalização):** na Tela Inicial, marque **"Modo de teste: Abas locais neste navegador"**, crie a sala e abra o link gerado (`?sala=CODIGO&modo=local`) em outra aba do mesmo navegador. As duas abas sincronizam via `BroadcastChannel` usando o mesmo protocolo em chunks de 64 KB.
3. **Simulador de 2º leitor (uma única aba):** dentro da sala como Host, abra o painel **"Simular 2º leitor"** na barra superior (ícone de usuários/teste) para adicionar um leitor fictício e disparar votos manualmente (`1/2` → `2/2`).

Você também pode clicar em **"Carregar HQ de demonstração"** para testar zoom, pan, bordas e Modo Rolagem imediatamente sem precisar selecionar um arquivo do computador.

---

## Configurar GitHub Pages, `VITE_PUBLIC_URL` e `VITE_GOOGLE_DRIVE_API_KEY`

1. No repositório do GitHub, acesse **Settings → Pages**.
2. Em **Build and deployment → Source**, selecione **GitHub Actions**.
3. Acesse **Settings → Secrets and variables → Actions → Variables** e clique em **New repository variable**:
   - **Name:** `VITE_PUBLIC_URL` — **Value:** `https://<seu-usuario>.github.io/<nome-do-repositorio>` (ex: `https://zlucskywalker.github.io/DuoHQ`). *(Se omitida, os workflows usam automaticamente `https://<owner>.github.io/<repo>`.)*
   - **Name:** `VITE_GOOGLE_DRIVE_API_KEY` *(opcional)* — chave pública da Google Drive API v3 para permitir que o Host cole links do Google Drive (compartilhados como *"Qualquer pessoa com o link"*) e cada leitor baixe o arquivo em paralelo sem usar o DataChannel WebRTC.
4. Faça push na branch `main` — o workflow **Deploy to GitHub Pages** (`deploy-pages.yml`) publicará o app e o PWA automaticamente.

---

## Gerar Novas Versões do APK Android (GitHub Actions)

O projeto já inclui `capacitor.config.ts` e o workflow `.github/workflows/build-android-apk.yml`, que gera a pasta `android/` (caso ainda não exista), sincroniza `dist/`, compila `./gradlew assembleDebug` e publica o arquivo **`sala-de-leitura.apk`** diretamente em uma **GitHub Release**.

### Opção 1: Via Tag (recomendado)

```bash
git tag v1.0.0
git push origin v1.0.0
```

### Opção 2: Disparo Manual

1. Vá na aba **Actions** do repositório no GitHub.
2. Selecione **Build Android APK**.
3. Clique em **Run workflow**, informe opcionalmente a tag (ex: `v1.0.1`) e execute.
4. Ao finalizar, baixe `sala-de-leitura.apk` na aba **Releases** e instale no Android.

> **Nota:** o workflow compila em modo `debug` para permitir instalação direta sem necessidade de configurar keystore na primeira etapa. Para publicar na Play Store futuramente, adicione uma keystore via GitHub Secrets e altere para `assembleRelease`.

---

## Estrutura do Projeto

```text
.
├── .github/workflows/
│   ├── deploy-pages.yml         # Deploy contínuo do PWA no GitHub Pages
│   └── build-android-apk.yml    # Build do APK Android (Capacitor + Gradle) e Release
├── public/icons/                # Ícones PNG do PWA e apple-touch-icon (iOS)
├── src/
│   ├── components/
│   │   ├── HomeScreen.tsx       # Tela inicial (apelido, criar/entrar sala, convite)
│   │   ├── PageNavigator.tsx    # Modo Rolagem (grade de miniaturas, capítulos, slider)
│   │   ├── Reader.tsx           # Leitor com react-zoom-pan-pinch e bordas 15%
│   │   ├── RoomTopBar.tsx       # Barra superior translúcida e controles da sala
│   │   └── TransferOverlay.tsx  # Progresso de envio/recebimento P2P (64 KB chunks)
│   ├── hooks/
│   │   ├── useReadingRoom.ts    # Estado da sala, P2P, reconexão e ciclo de documentos
│   │   └── useWakeLock.ts       # Screen Wake Lock durante a leitura
│   ├── services/
│   │   ├── p2p.ts               # Transporte estrela (PeerJS + BroadcastChannel local)
│   │   └── parsers/
│   │       ├── cbzParser.ts     # JSZip + ordenação natural + revokeObjectURL
│   │       ├── epubParser.ts    # epubjs em modo paginado escuro + capítulos
│   │       ├── pdfParser.ts     # pdfjs-dist com worker local empacotado pelo Vite
│   │       ├── types.ts         # Contratos de documentos parseados
│   │       └── index.ts         # Roteador de parsers + HQ de demonstração
│   ├── types/room.ts            # Tipos de domínio e protocolo de mensagens P2P
│   ├── utils/
│   │   ├── gestureMath.ts       # Diferenciação toque curto (<10px, <300ms) e zonas 15%
│   │   ├── inviteLink.ts        # Montagem e parsing de links ?sala=CODIGO
│   │   ├── roomCode.ts          # Geração e validação de códigos LEITURA-XXXX
│   │   └── votingMachine.ts     # Máquina de estados de votação unânime
│   └── __tests__/               # Testes unitários (Vitest)
├── capacitor.config.ts
├── vite.config.ts
└── package.json
```
