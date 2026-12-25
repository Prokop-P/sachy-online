# Šachy Online ♟

Otevři rovnou v prohlížeči — **žádná registrace, žádná hesla, žádné maily**:

👉 **https://prokop-p.github.io/sachy-online/**

Stačí zadat přezdívku, kliknout na **Vytvořit hru**, poslat kamarádovi odkaz a hrajete!

## Funkce
- **Online místnosti** — vytvoř hru, pošli kamarádovi odkaz (`?room=KÓD`) nebo 6místný kód
- **Kompletní pravidla FIDE** ověřovaná na serveru:
  - rošáda (malá i velká), brání mimochodem (*en passant* včetně vazby), povýšení pěšce
  - šach, šachmat, pat, nedostatek materiálu, trojnásobné opakování pozice, pravidlo 50 tahů
- **Volitelné časové kontroly** (bez času, `3+2`, `5+0`, `5+3`, `10+0`, `15+10`)
- **Automatické znovupřipojení** (po obnovení stránky zůstaneš na svém místě díky tokenu v `localStorage`)
- **Nabídka remízy, vzdání, odveta (s prohozením barev), chat a divácký režim**
- **Přehrávání tahů přetažením i kliknutím**, zvýraznění legálních tahů, posledního tahu a šachu
- **Zápis tahů (SAN) + kopírování PGN**, sebrané figury a materiálová převaha
- **3 barevné motivy šachovnice** a syntetizované zvukové efekty (Web Audio API)
- **Lokální režim** (2 hráči u jednoho zařízení s možností vrátit tah)

## Online nasazení na Render (zdarma, stálá adresa)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Prokop-P/sachy-online)

1. Klikni na tlačítko **Deploy to Render** výše (přihlas se přes GitHub).
2. Soubor [`render.yaml`](./render.yaml) vše automaticky nastaví (free tarif, `npm start`, health check `/api/health`).
3. Za minutu dostaneš veřejnou HTTPS adresu typu `https://sachy-online.onrender.com`, kterou můžeš rovnou poslat kamarádovi!

> Poznámka: Na bezplatném tarifu Render se server po 15 minutách nečinnosti uspí a první otevření pak trvá zhruba 30 sekund. Během hraní zůstává vzhůru.

## Spuštění lokálně (volitelné)

Vyžaduje Node.js 18+.

```bash
npm start
```

Pak otevři v prohlížeči: **http://localhost:3000**

## Testy

```bash
npm test
```
