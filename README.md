# Acampa — gestão de acampamento (local-first + WhatsApp + IA)

## Como funciona
```
 Participantes ──WhatsApp──▶  NUVEM (esta app, com internet) ◀──sync──▶  LOCAL (notebook no acampamento)
                              bot • portal • leitura de comprovante      painel • check-in • cantina • relatórios
                              fila de avisos                             funciona sem internet
```
A mesma aplicação roda nos dois lugares. Online: recebe WhatsApp, lê comprovantes, envia avisos.
Offline (no local): tudo do painel continua; o que depende de internet (IA, WhatsApp) fica na fila e retoma sozinho.

## Rodar
Requer Node 22.5+.
```bash
cp .env.example .env   # edite ADMIN_PASSWORD etc.
npm install
npm run import -- planilha.xlsx     # opcional: importa sua planilha atual
npm start                           # http://localhost:3000
npm test
```
Sem credenciais do WhatsApp usa o **simulador** (aba WhatsApp) — dá para testar todo o fluxo.

## WhatsApp (Meta Cloud API)
Webhook: `POST/GET {PUBLIC_URL}/webhook/whatsapp` (verify token = WA_VERIFY_TOKEN). Avisos em massa fora da janela de 24h exigem **template aprovado** (Config → template).

## Instância local + nuvem
Nuvem: `SYNC_TOKEN`, WhatsApp e IA configurados. Local: `SYNC_REMOTE_URL`, mesmo `SYNC_TOKEN`, `WA_DISPATCH=0`.
Conflitos: vence a última alteração por registro. Docker: `docker build -t acampa . && docker run -p 3000:3000 -v acampa:/data --env-file .env acampa`.
