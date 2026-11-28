# TV Player per VIDAA

Lettore IPTV da aprire nel browser delle TV Hisense VIDAA (provato con Chrome 111).
Accesso con server Xtream (server, utente, password) oppure con un indirizzo di lista M3U.

**Indirizzo dell'app:** https://lamiatv.github.io/vidaa-player/

Nessun utente o password è scritto in questo repo: i dati restano solo nella memoria del browser della TV.

## Uso col telecomando

| Dove | Tasto | Cosa fa |
|---|---|---|
| Ovunque | Frecce | muoversi |
| Liste | OK | apre categoria / canale / serie |
| Liste | Rosso | aggiunge o toglie dai preferiti |
| Liste | CH+ / CH- | pagina su / giù |
| Liste | Indietro | colonna precedente (o lista serie) |
| TV in diretta | Su / Giù o CH+ / CH- | canale precedente / successivo |
| TV in diretta | OK | mostra nome e guida TV |
| Film e serie | Sinistra / Destra | indietro / avanti 30 secondi |
| Film e serie | OK | pausa / riprendi |
| Lettore | Indietro | torna alla lista |

L'app ricorda l'ultimo canale guardato e riparte da lì.

Si possono anche passare i dati nell'indirizzo, dopo il `#` (non arrivano a nessun server e vengono cancellati subito dalla barra):

```
https://lamiatv.github.io/vidaa-player/#s=http://server:8080&u=UTENTE&p=PASSWORD
https://lamiatv.github.io/vidaa-player/#m=http://indirizzo/lista.m3u
```
(`x=` imposta il proxy.)

## Perché serve un proxy

La pagina è in https, quasi tutti i server IPTV sono in http: il browser della TV blocca le chiamate
alle API (categorie, canali, guida). Il video invece parte lo stesso, perché lo carica direttamente il lettore della TV.
Il proxy serve quindi **solo per le API**, non per il video.

### Proxy gratuito su Cloudflare (consigliato)

1. Vai su https://dash.cloudflare.com/sign-up e crea un account gratuito.
2. Nel menu a sinistra apri **Compute (Workers)** → **Workers & Pages** → **Create** → **Create Worker** (modello "Hello World").
3. Come nome scrivi `vidaa-proxy` e premi **Deploy**.
4. Premi **Edit code**, cancella tutto, incolla il contenuto di [`worker/worker.js`](worker/worker.js) e premi **Deploy**.
5. Copia l'indirizzo del worker, tipo `https://vidaa-proxy.NOMEACCOUNT.workers.dev`.
6. (Fatto: in uso https://vidaa-player.vercel.app/api/proxy su Vercel.) Mettilo nel campo **Proxy** della schermata di accesso sulla TV, oppure scrivilo in [`config.js`](config.js) così è già pronto.

Il worker non è un proxy aperto: risponde solo all'app (`https://lamiatv.github.io`) e solo per
`player_api.php`, `get.php`, `xmltv.php` (e liste `.m3u` se `ALLOW_M3U=1`). Facoltativo: in
**Settings → Variables** si può aggiungere `ALLOWED_HOSTS` con il proprio server (es. `server.tv:8080`) per
bloccare tutti gli altri. Il piano gratuito comprende 100.000 richieste al giorno.

Se il provider blocca gli indirizzi di Cloudflare (login che non risponde), usare il proxy IIS qui sotto.

### In alternativa: proxy su IIS

Copiare [`proxy/proxy.asp`](proxy/proxy.asp) su un sito IIS raggiungibile **in https**, scrivere nel file l'indirizzo del server
Xtream (`TARGET_BASE`) e mettere `https://tuodominio/.../proxy.asp` nel campo Proxy.

## Pubblicazione

GitHub Pages: Settings → Pages → Deploy from a branch → `main` / `(root)`.

## Licenze

`vendor/hls.min.js` è hls.js (Apache 2.0), vedi `vendor/hls.LICENSE`.

## Installarla come app sulla TV (frecce e Indietro veri)

Nel browser VIDAA le frecce muovono la "manina" e Indietro esce: la pagina riceve solo OK, CH+/CH- e i numeri
(per questo nel browser si naviga con 2/8/4/6/5/0). Installata come app, invece, riceve tutti i tasti.

Con un Mac (o PC con Python 3) sulla stessa rete della TV:

```
curl -O https://lamiatv.github.io/vidaa-player/installer/installa-app.py
sudo python3 installa-app.py
```

Poi seguire le istruzioni stampate: DNS della TV = indirizzo del computer, aprire `https://vidaahub.com` dal
browser della TV, premere **Installa**, rimettere il DNS su Automatico e riavviare la TV.
Il programma risponde da sé solo per `vidaahub.com`; tutti gli altri indirizzi vengono girati a 1.1.1.1.
Non è garantito: su alcuni firmware Hisense ha tolto la funzione di installazione.
