# Šachy Online ♟

Webová aplikace pro hraní šachů online s kamarádem v reálném čase — kompletně v češtině a **bez externích závislostí** (běží na čistém Node.js).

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

## Spuštění

Vyžaduje Node.js 18+.

```bash
npm start
```

Pak otevři v prohlížeči: **http://localhost:3000**

## Jak hrát s kamarádem online

### 1. Stejná Wi-Fi (doma)
Po spuštění server vypíše i adresu v místní síti (např. `http://192.168.1.42:3000`). Kamarád ji stačí otevřít ve svém prohlížeči.

### 2. Přes internet (rychle přes tunel)
Nech běžet `npm start` a v druhém terminálu spusť např.:

```bash
cloudflared tunnel --url http://localhost:3000
```
nebo s [ngrok](https://ngrok.com/):
```bash
ngrok http 3000
```
Získáš veřejnou HTTPS adresu, kterou pošleš kamarádovi.

### 3. Nasazení na server / zdarma hosting
Aplikace používá `process.env.PORT` a nevyžaduje žádný build ani databázi, takže ji snadno nasadíš na Render, Railway, Fly.io nebo vlastní VPS pomocí příkazu `npm start`.

## Testy

```bash
npm test
```
